---
title: 'Qwen4 로컬 배포 가이드: 35B MoE·멀티모달·1M 컨텍스트의 현실적 하드웨어 경계'
date: 2026-12-08 00:20:00 +0900
categories: ["AI 에이전트"]
description: 'Qwen4-35B-A3B의 BF16·FP8·GGUF·oMLX 체크포인트를 구분하고 Transformers·llama.cpp·vLLM·SGLang별 배포 경로와 메모리·컨텍스트의 실제 경계를 정리한다.'
featured_image: 'https://picsum.photos/seed/qwen4-local-deployment-hardware-boundaries/1600/900'
tags: [qwen4, moe, local-llm, multimodal, transformers, llama-cpp, vllm, sglang, mlx]
---

![푸른 하늘 아래 피어난 분홍 꽃송이](https://picsum.photos/seed/qwen4-local-deployment-hardware-boundaries/1600/900)

Qwen4-35B-A3B를 “3.8B 모델이라 노트북에서도 가볍다”거나 “총 56B이므로 35B라는 이름이 틀렸다”고 요약하면 둘 다 핵심을 놓친다. 이 모델은 약 **35B 본체**를 가진 MoE이고, 토큰 하나를 처리할 때 본체에서 약 **3.8B가 활성화**된다. 여기에 약 **20.5B Per-Layer N-gram Embedding(PLE)**이 별도로 붙는다. Hugging Face의 출시 글은 이를 합쳐 약 56B로 설명하며, 텍스트·이미지·비디오 입력과 1M 토큰 컨텍스트를 지원한다고 소개한다.[1]

따라서 로컬 배포의 첫 질문은 “활성 파라미터가 몇 개인가”에서 벗어나 **저장해야 하는 가중치가 얼마나 되는가, 본체·PLE·비전 인코더·MTP를 어디에 둘 것인가, KV 캐시와 런타임 작업 공간을 얼마나 남길 것인가**다. 3.8B 활성량은 토큰당 계산량을 이해하는 값이지, 3.8B 모델 파일만 메모리에 올리면 된다는 뜻이 아니다.

이 글은 공개 자료를 바탕으로 배포 경계를 설계하며 실제 장비 벤치마크 결과를 제시하지 않는다. 공개된 모델 카드와 각 런타임의 공식 레시피를 기준으로 배포 경로를 나누고, 숫자는 출처가 명시한 체크포인트 크기·메모리 조건 또는 공급자 벤치마크로만 적는다. 독자의 장비에서 같은 처리량이나 메모리 사용량을 보장하지 않는다.

## 모델의 세 가지 숫자를 읽는 순서

Qwen 모델 카드는 언어 모델 본체를 35B, 활성량을 약 3B로 반올림해 표기하고, 20B n-gram embedding과 2B MTP를 별도로 적는다. 더 세부적으로는 40개 층, 256개 routed expert 중 8개와 shared expert 1개 활성, 1,048,576 토큰의 native context를 명시한다.[2] 출시 글의 약 3.8B 활성·20.5B PLE와 모델 카드의 반올림 표기는 충돌이라기보다 표시 정밀도의 차이다. 이 글에서는 경계를 보존하기 위해 **35B 본체, 토큰당 약 3.8B 활성, 약 20.5B PLE**라고 쓴다.

| 숫자 | 의미 | 로컬 배포에서의 해석 |
|---|---|---|
| 약 35B | MoE 언어 본체의 전체 파라미터 | 활성 expert만 계산해도 본체 가중치는 저장·배치해야 한다 |
| 토큰당 약 3.8B 활성 | routed expert와 shared path 등 한 토큰이 실제로 거치는 부분 | decode 계산량의 단서이지 모델 상주 메모리의 크기가 아니다 |
| 약 20.5B PLE | layer 2의 bigram·trigram lookup용 표 | 접근 행이 희소하므로 RAM·GPU·SSD 배치를 런타임이 다르게 선택할 수 있다 |
| MTP | 여러 다음 토큰을 예측하는 별도 모듈 | speculative decoding을 켜면 처리량 기회가 생기지만 추가 가중치·작업 공간이 필요하다 |
| 1,048,576 토큰 | 모델이 지원하는 native 최대 컨텍스트 | 모든 로컬 장비에서 그 길이가 실용적이거나 자동으로 확보된다는 뜻이 아니다 |

Qwen4의 긴 컨텍스트는 모든 층에서 전통적인 full attention을 반복하는 구조와도 다르다. 세 개의 Gated DeltaNet 층 다음에 한 개의 Qwen Sparse Attention 층을 두는 패턴을 열 번 반복한다. sparse attention은 과거 전체를 무조건 같은 방식으로 읽는 대신 후보 블록을 고른다. 이 설계가 캐시 압력을 줄이더라도 **컨텍스트 비용을 0으로 만들지는 않는다**. 입력 토큰, QSA indexer cache, GDN state, KV cache, 비전 토큰, 동시 요청 수, 출력 버퍼가 모두 런타임 메모리를 사용한다.

## BF16·FP8·GGUF·oMLX별 실행 경로

배포 실패를 줄이려면 **체크포인트 형식과 실행 엔진의 조합**부터 고른다. llama.cpp용 공식 GGUF 저장소는 Q4_K_M·Q8_0과 비전·MTP 보조 파일을 별도 artifact로 제공한다.[3]

서버 경로도 엔진별로 나뉜다. vLLM과 SGLang은 각각 Qwen4 전용 레시피에서 checkpoint precision, PLE 배치, cache dtype과 speculative decoding 조건을 명시한다.[4][5]

### BF16: 기준 품질과 호환성, 가장 큰 저장·메모리 요구

`Qwen/Qwen4-35B-A3B`는 Transformers 형식의 BF16 중심 원본 체크포인트다. 모델 카드에는 Apache-2.0, causal language model with vision encoder, native 1,048,576 context가 명시되어 있다.[2] Transformers로 기능을 확인하거나, 데이터센터 GPU에서 vLLM·SGLang의 BF16 경로를 평가할 때 기준점으로 삼기 좋다.

하지만 “35B × 2바이트”만 계산해 적합성을 판정하면 PLE, MTP, 비전 인코더와 부가 메모리를 빠뜨린다. 반대로 MoE의 활성량만 보고 3.8B급 메모리를 예상해서도 안 된다. 모델을 내려받기 전 저장 공간과 host memory, accelerator memory, 캐시 예산을 각각 계산해야 한다.

### FP8: 서버용 저장·전송 부담과 호환 범위

FP8 체크포인트는 vLLM·SGLang처럼 해당 형식과 커널을 명시적으로 지원하는 서버 경로에 맞는다. GPU가 FP8 연산 또는 해당 엔진의 변환·커널 경로를 지원하는지 확인해야 한다. “8비트니까 어느 GPU든 BF16의 절반으로 실행된다”는 식의 결론은 위험하다. 엔진은 PLE를 host RAM으로 내릴 수 있고, attention indexer나 KV cache에 별도 dtype을 쓰며, 작업 공간도 확보한다.

vLLM 공식 레시피는 FP8 본체를 GPU에 두고 n-gram table을 host RAM으로 offload하는 구성을 설명한다. 같은 문서가 제시하는 GPU-resident weight와 host-memory 숫자는 특정 체크포인트·엔진 구성에 대한 **vLLM 프로젝트의 산정값**이지 이 글의 실측이 아니다.[4] 장비 구매 기준으로 쓰기 전에는 정확한 이미지 digest, 모델 revision, context cap, 동시성으로 직접 재측정해야 한다.

### GGUF: CPU·GPU 혼합에서 파일 크기 너머 보기

`ggml-org/Qwen4-35B-A3B-GGUF`는 llama.cpp용 공식 변환 저장소다. Q4_K_M, Q8_0 등 형식과 비전용 mmproj, MTP sidecar를 제공한다. 특히 PLE n-gram table을 기본 lazy mode에서 디스크로부터 필요할 때 읽어 RAM 상주를 피할 수 있다고 모델 카드가 설명한다.[3]

GGUF 파일의 디스크 크기만 보고 RAM·VRAM 적합성을 판정하면 안 된다. 실행 시에는 선택한 GPU offload, context, KV cache dtype, batch와 ubatch, mmproj, MTP sidecar, mmap·lazy mode에 따라 상주량이 달라진다. SSD에 둔 PLE는 메모리를 아낄 수 있지만 저장장치 지연과 I/O 패턴이 처리량에 영향을 줄 수 있다. 이 글은 특정 GPU에서 몇 토큰/초가 나온다고 추정하지 않는다.

### oMLX: Apple Silicon 통합 메모리와 SSD PLE offload를 활용하는 경로

Apple Silicon에서는 MLX 계열 체크포인트와 oMLX를 구분해 본다. `mlx-community/Qwen4-35B-A3B-oQ4e-mtp` 모델 카드는 언어 본체, PLE, 비전 인코더, MTP를 포함한 mixed-precision 체크포인트이며, PLE를 메모리에 둘 때와 SSD offload할 때의 **weights in memory**를 별도로 공개한다. 동시에 KV cache와 runtime buffer는 그 숫자에 추가된다고 명시한다.[6]

여기서 공개 숫자를 “이 용량의 Mac이면 무조건 실행”으로 바꾸면 안 된다. macOS와 다른 앱, Metal allocation, 긴 context, 비전 입력, 동시 요청이 같은 unified memory를 사용한다. SSD offload도 무료 메모리가 아니라 PLE 접근 위치를 바꾸는 선택이다. 모델 카드가 요구하는 Trust Remote Code는 tokenizer와 chat rendering용 Python 코드를 저장소에서 실행한다는 뜻이므로, revision을 명시하고 코드를 검토한 뒤 격리된 계정에서 시작해야 한다.[6]

## 런타임은 네 갈래로 고른다

### 1. Transformers: 기능·전처리·출력 기준선을 만드는 경로

Transformers는 텍스트·이미지·비디오 전처리, chat template, `reasoning_effort`, tool schema가 예상대로 동작하는지 확인하기 좋다. 출시 글은 `image-text-to-text` pipeline과 `AutoModelForMultimodalLM` 예제를 제공한다.[1]

```python
from transformers import pipeline

pipe = pipeline(
    "image-text-to-text",
    model="Qwen/Qwen4-35B-A3B",
    processor="huggingface/Qwen4-35B-A3B-processor",
    device_map="auto",
)

result = pipe(
    [{"role": "user", "content": "한국어로 MoE와 PLE의 차이를 설명해 줘."}],
    max_new_tokens=256,
    return_full_text=False,
)
print(result[0]["generated_text"])
```

이 코드는 **공식 예제를 단순화한 시작점이며 여기서 실행한 결과가 아니다**. `device_map="auto"`는 적합성 보증이 아니라 배치 시도다. 시작 전에 모델 revision과 Transformers 버전을 명시하고, 첫 fixture는 짧은 텍스트로 제한한다. 이후 이미지 한 장, 짧은 영상, tool call 순으로 기능을 추가한다. 영상은 `torchcodec`과 `ffmpeg` 같은 추가 의존성이 필요하다고 출시 글이 안내한다.[1]

Transformers의 역할을 곧바로 고동시성 서버로 확대하지 않는 편이 좋다. 단일 요청의 tokenizer·chat template·멀티모달 결과를 기준선으로 저장한 뒤, 같은 fixture를 vLLM이나 SGLang에 보내 차이를 찾는다.

### 2. llama.cpp: 데스크톱·노트북의 GGUF 경로

llama.cpp의 최소 시작은 공식 GGUF 저장소를 직접 지정하는 방식이다.[3]

```bash
# 제안 실행안: 최신 Qwen4 지원 빌드와 모델 revision을 먼저 고정한다.
llama serve -hf ggml-org/Qwen4-35B-A3B-GGUF:Q4_K_M
```

첫 실행에서는 **짧은 text fixture의 정상 로딩과 완결된 응답**을 목표로 삼는다. 그다음 `--mmproj`를 포함한 이미지 입력, MTP sidecar를 이용한 speculative decoding, GPU layer offload, context cap을 하나씩 추가한다. 한 번에 모두 켜면 품질 차이, OOM, 느린 저장장치, MTP 문제의 원인을 가리기 어렵다.

로그에는 정확한 llama.cpp commit, GGUF revision·quant, PLE lazy mode, mmproj와 MTP sidecar, context, GPU offload, KV cache dtype을 남긴다. Q4라는 이름이 같아도 PLE와 작은 tensor의 양자화 정책이 다를 수 있으므로 서로 다른 community quant를 같은 모델처럼 비교하지 않는다.

### 3. vLLM: NVIDIA·AMD 서버의 OpenAI 호환 API와 처리량 경로

vLLM은 동시 요청, prefix caching, tool calling, reasoning parser, speculative decoding을 묶은 서버 경로다. Qwen4 전용 공식 레시피는 `vllm/vllm-openai:qwen4` 이미지, FP8 checkpoint, Qwen4 tool·reasoning parser, MTP 설정을 제시한다.[4]

중요한 플래그는 `--max-model-len auto`다. 이는 항상 1M을 예약한다는 뜻이 아니다. 공식 레시피는 KV cache가 허용하면 전체 window를 쓰고, 부족하면 startup log에 기록하면서 길이를 낮춘다고 설명한다.[4] 운영 계약이 32K나 128K라면 `auto`에 맡기지 말고 명시적 상한을 정해, 같은 길이에서 startup과 요청 거부를 시험하는 편이 재현성이 높다.

또한 공식 예제의 H200 단일 요청 약 330 tokens/s와 64 concurrent 약 2,660 output tokens/s는 Hugging Face 글에 실린 **공급자 벤치마크**다.[1] H200 141GB, BF16 checkpoint, NVFP4 KV cache, FP8 indexer, MTP 2-token draft 등 그 조건을 떼고 일반 성능으로 인용해서는 안 된다. 다른 GPU, context, prompt 길이, 비전 입력에서 같은 결과를 기대할 근거가 없다.

### 4. SGLang: 하드웨어별 배치 전략과 PLE 위치를 더 세밀하게 고르는 경로

SGLang cookbook은 BF16·FP8·NVFP4와 NVIDIA·AMD·PPU·로컬 장비를 조합하고, PLE를 GPU·host RAM·file backend 중 어디에 둘지 하드웨어별로 다르게 제시한다.[5] 이는 “SGLang이 언제나 더 빠르다”는 비교가 아니라, Qwen4의 비정상적으로 큰 PLE와 sparse 구조를 배포 토폴로지에 맞게 다루는 레시피다.

공식 문서에는 RTX 5090, RTX PRO 6000, DGX Spark 같은 장비별 메모리와 처리량 표도 있다. 그 수치는 SGLang 팀이 명시한 체크포인트, 입력·출력 길이, speculative strategy, PLE placement에서 얻은 **프로젝트 측 측정값**이다.[5] 이 글은 이를 독립 실측으로 재포장하지 않는다. 특히 16GB GPU용 paged experts 경로는 문서 자체가 experimental이며 물리 16GB GPU 검증이 pending이라고 밝힌다. 운영 권장안이 아니라 연구 후보로만 분류해야 한다.[5]

## 1M 컨텍스트의 운영 상한 정하기

1M 지원을 확인하는 것과 1M을 서비스 SLO로 선언하는 것은 다른 일이다. 길이가 늘어나면 최소 다섯 비용이 함께 바뀐다.

1. **Prefill 시간:** 첫 토큰 전까지 긴 입력을 읽는 시간이 증가한다.
2. **캐시와 state:** QSA가 희소해도 KV·indexer·GDN state가 사라지지 않는다.
3. **동시성:** 한 요청이 큰 캐시를 차지하면 같은 장비의 수용 요청 수가 줄어든다.
4. **입력 품질:** 1M 토큰을 넣을 수 있다는 사실이 관련 정보를 잘 찾는다는 보장은 아니다.
5. **멀티모달 비용:** 이미지와 영상은 processor가 visual token으로 바꾸며, 영상 frame sampling 설정도 입력 규모를 바꾼다.

그래서 context는 8K → 32K → 128K → 목표 상한처럼 단계적으로 올린다. 각 단계에서 모델 로딩 후 여유 메모리, TTFT, decode throughput, 요청 실패율, 동시성, 답의 근거 회수율을 함께 본다. 1M에서 한 번 응답했다는 결과만으로 운영 가능하다고 판정하지 않는다. 반복 실행, 다른 길이 요청과의 혼합, cache eviction, 취소 후 메모리 회수까지 확인해야 한다.

긴 문서 평가도 “정답이 자연스럽다”로 끝내지 않는다. 정해진 위치에 서로 충돌하는 사실과 고유한 needle을 넣고, 답이 어느 구간을 근거로 했는지 요구한다. context를 늘릴수록 정확도가 계속 오른다고 가정하지 말고, 동일 질문을 32K·128K·목표 길이에서 비교한다. 로컬 장비가 1M을 수용하지 못해도 실제 업무의 99백분위 입력이 48K라면 더 작은 명시적 상한이 올바른 선택일 수 있다.

## 배포 전에 메모리 예산표부터 만든다

직접 측정하지 않은 “최소 VRAM” 숫자를 만들지 않으려면 아래 항목을 별도 열로 둔다.

| 예산 항목 | 확인 방법 | 실패 신호 |
|---|---|---|
| checkpoint on disk | repo의 실제 파일 목록·revision·다운로드 크기 | 저장 공간 부족, 부분 다운로드 |
| resident model weights | 엔진 startup log와 OS/GPU 계측 | load 중 OOM, 과도한 swap |
| PLE 위치 | GPU/RAM/SSD 설정과 실제 resident set | 예상 밖 RAM 상주, SSD 병목 |
| KV·GDN·indexer state | context와 concurrency별 증가량 계측 | 길이 증가 시 OOM 또는 context 자동 축소 |
| vision·MTP | 기능 on/off A/B | sidecar 누락, 추가 OOM, 오히려 느려짐 |
| runtime workspace | warmup 전후 peak 관찰 | 첫 실요청에서만 OOM |
| OS·다른 프로세스 headroom | 배포 전후 memory pressure | 전체 시스템 swap·응답 정지 |

노트북에서는 RAM과 VRAM이 별도인지, Apple Silicon처럼 unified memory인지부터 구분한다. 서버에서는 PLE가 host RAM에 있어도 GPU 본체와 KV cache가 별도 병목일 수 있다. 디스크 offload를 쓴다면 NVMe 여유 용량뿐 아니라 모델 파일이 실제로 놓인 volume, 암호화·네트워크 filesystem 여부, cold start를 함께 기록한다.

## 재현 가능한 검증 순서

**1단계 — artifact 기록.** 모델 repo와 revision, processor/tokenizer revision, quant repo, mmproj·MTP sidecar, 컨테이너 digest 또는 runtime commit을 기록한다. Apache-2.0 가중치라는 사실은 확인됐지만, 이것이 전체 학습 데이터와 완전한 사전학습 재현성을 공개했다는 뜻은 아니다.[2]

**2단계 — 짧은 text smoke.** thinking을 끈 짧은 한국어 질의로 로딩, Unicode, 종료 토큰, usage를 확인한다. 그다음 `low`와 `high` reasoning을 나눠 출력·latency를 비교한다. 런타임마다 `off`와 `none` 매핑이 다를 수 있으므로 API 응답의 reasoning field까지 확인한다.

**3단계 — 멀티모달 smoke.** 같은 이미지와 짧은 영상을 사용해 processor 설정, frame sampling, mmproj/vision encoder 로딩을 검증한다. 텍스트 경로가 통과했다고 멀티모달도 통과한 것으로 처리하지 않는다.

**4단계 — 길이 사다리.** 8K, 32K, 128K, 실제 목표 길이에서 TTFT·peak memory·정답 회수율을 측정한다. startup이 `auto`로 context를 낮췄다면 요청이 통과해도 목표 상한 검증은 실패다.

**5단계 — 동시성.** 단일 요청과 목표 concurrency를 따로 측정한다. 짧은 요청 사이에 긴 요청을 섞고, 취소·timeout·cache eviction 이후 메모리가 회수되는지 본다.

**6단계 — 기능 A/B.** MTP on/off, PLE RAM/SSD, KV dtype, vision on/off를 한 번에 하나만 바꾼다. speculative decoding은 항상 빠르다고 가정하지 않고 acceptance rate와 end-to-end latency로 판단한다.

**7단계 — 품질 회귀.** BF16 또는 신뢰할 기준 endpoint와 양자화 경로를 같은 fixture로 비교한다. 한국어 지시 준수, 코드 테스트, JSON schema, tool call, 이미지 OCR, 장문 근거 회수를 별도 점수로 둔다. 벤더 모델 카드의 공개 benchmark는 Qwen 측 또는 카드가 인용한 평가 결과이며, 내 업무 품질을 대신하지 않는다.[2]

## 현실적인 선택표

- **한두 명의 개발자가 노트북에서 텍스트 중심으로 시험한다:** 최신 llama.cpp + 공식 GGUF부터 시작한다. Apple Silicon에서 MLX 통합과 이미지·MTP가 중요하면 oMLX 체크포인트를 검토하되 unified memory와 PLE SSD offload를 계측한다.
- **Python에서 모델 동작과 멀티모달 전처리를 확인한다:** Transformers로 짧은 기준 fixture를 만든다. 처리량 서버의 최종 선택으로 자동 승격하지 않는다.
- **GPU 서버에서 OpenAI 호환 API와 동시 요청이 필요하다:** vLLM 또는 SGLang의 Qwen4 전용 이미지·recipe를 고른다. 범용 latest image보다 검증한 digest를 명시한다.
- **PLE를 host RAM이나 SSD로 보내야 한다:** 엔진별 offload 구현을 확인한다. 같은 “offload”라도 mmap, lazy load, file backend, host-resident table은 성능과 장애 방식이 다르다.
- **1M이 꼭 필요하다:** 실제 입력 분포와 회수 품질을 증명한 뒤 확장한다. 그 후 명시적 context cap, concurrency 1, 충분한 headroom으로 시작해 확장한다.
- **직접 측정 장비가 없다:** 공급자 수치를 그대로 인용하고 조건을 붙인다. 임의의 최소 VRAM·tokens/s 표를 만들지 않는다.

Qwen4-35B-A3B의 장점은 “3.8B처럼 가벼운 56B”라는 한 줄에 있지 않다. 계산이 집중되는 MoE 본체와, 희소 lookup이 가능한 대형 PLE, sparse attention, MTP를 서로 다른 계층에 배치할 수 있다는 데 있다. 그 유연성 때문에 같은 모델도 Transformers BF16, 서버용 FP8, llama.cpp GGUF, Apple Silicon oMLX에서 메모리 지도가 완전히 달라진다.

따라서 성공적인 로컬 배포의 기준은 최대 컨텍스트 숫자나 한 번의 tokens/s가 아니다. **정확한 artifact를 기록하고, 본체·PLE·캐시·비전을 각각 계측하며, 실제 입력 길이와 동시성에서 품질·메모리·지연을 함께 통과하는 것**이다. 1M은 사용할 수 있는 상한이고, 3.8B는 활성 계산량이며, 약 20.5B PLE는 없어진 가중치가 아니다. 이 세 경계를 지키면 장비에 맞는 경로를 고를 수 있고, 지키지 않으면 양자화 이름 하나로는 설명되지 않는 OOM과 성능 저하를 만나게 된다.

## Sources

[1] https://huggingface.co/blog/qwen4
[2] https://huggingface.co/Qwen/Qwen4-35B-A3B
[3] https://huggingface.co/ggml-org/Qwen4-35B-A3B-GGUF
[4] https://recipes.vllm.ai/Qwen/Qwen4-35B-A3B
[5] https://docs.sglang.io/cookbook/autoregressive/Qwen/Qwen4-35B-A3B
[6] https://huggingface.co/mlx-community/Qwen4-35B-A3B-oQ4e-mtp

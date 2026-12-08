---
title: "AWS Assurance GA: 15+ 프레임워크를 '준수 보장'으로 오해하지 않는 감사 준비 설계"
date: 2026-12-08 06:35:00 +09:00
categories: ["보안"]
description: "AWS Assurance GA의 15+ 프레임워크와 4,000+ 컨트롤 범위를 감사 준비 증거로 해석하고, 준수 보장이나 감사 의견으로 과장하지 않는 운영 경계를 정리한다."
featured_image: https://picsum.photos/seed/aws-assurance-ga-audit-readiness-boundary/1600/900
tags: [AWS Assurance, 컴플라이언스, 감사 준비, GRC, 증거 수집, AWS Organizations]
---

![이끼 낀 바위 협곡 사이로 푸른 강물이 흐른다](https://picsum.photos/seed/aws-assurance-ga-audit-readiness-boundary/1600/900)

AWS Assurance가 2026년 12월 1일 정식 출시됐다. AWS는 출시 시점에 15개 이상 규제 프레임워크, 4,000개 이상 컨트롤, 600개 이상 AWS 리소스 유형을 대상으로 연속 모니터링과 감사 준비를 지원한다고 발표했다.[1] 이 숫자는 넓은 카탈로그와 자동화 범위를 보여 주지만, 고객 조직의 규정 준수 인증서는 독립 감사 절차에서 나온다. Assurance의 산출물은 감사 준비 상태와 증거이며, 최종 준수 판단·감사 의견·법률 자문을 대신하지 않는다.

## GA가 된 것은 감사 준비 워크플로다

Assurance는 계정과 리전의 리소스를 발견하고 증거를 수집해 SOC 2, PCI DSS, NIST SP 800-53, FedRAMP 등 프레임워크의 컨트롤에 매핑한다. 사용자 정의 프레임워크도 만들 수 있다. Finding은 영향을 받는 리소스·계정·리전과 함께 우선순위화되고 개선 권고가 연결된다.[1]

여기서 “continuous compliance” 같은 표현은 조심해야 한다. Assurance는 온디맨드 assessment와 프레임워크별 Daily·Continuous 자동 assessment를 제공한다. Continuous mode는 리소스나 연결된 증거의 변경을 감지해 해당 control을 다시 평가하며 daily assessment를 대체한다.[2][3] 이 기능도 시간의 모든 순간에 법률·계약·업무 절차를 준수했다고 보장하지 않는다. 서비스 범위는 설정과 증거의 평가까지다. 조직의 통제 설계, 운영 효과성, 표본 선택, 예외 승인, 감사인 판단은 여전히 별도 책임이다.

## 기술 컨트롤과 비기술 컨트롤의 자동화 수준

기술 컨트롤은 AWS 리소스 설정과 수집 가능한 상태를 바탕으로 증거를 자동 수집·평가한다. 예를 들어 특정 리소스의 암호화나 구성 상태처럼 기계적으로 관찰할 수 있는 항목이 이 경로에 가깝다. 하지만 비기술 컨트롤은 동일하지 않다. Assurance가 필요한 artifact를 안내하면 사용자가 정책 문서나 절차 증거를 제출하고, 서비스가 그 증거가 요구사항을 충족하는지 평가한다.[1]

따라서 “4,000+ 컨트롤 자동 수집”이라고 쓰면 범위를 과장한다. 카탈로그 전체가 자동 수집되는 것이 아니라 기술 컨트롤에서 자동 수집의 이점이 크고, 비기술 컨트롤은 고객이 제출한 문서와 맥락에 의존한다. 문서가 존재한다는 사실과 절차가 실제로 운영됐다는 사실도 구분해야 한다. 승인 기록, 교육 이력, 예외 처리, 기간별 표본이 필요한 통제는 문서 한 건으로 끝나지 않는다.

실무에서는 각 컨트롤에 다음 증거 등급을 붙이는 편이 좋다.

| 등급 | 증거 예시 | 남는 검토 |
|---|---|---|
| 자동 관찰 | 리소스 구성, 계정·리전 상태 | 수집 범위와 시점 |
| 고객 제출 | 정책, 절차, 계약, 승인 기록 | 진본성·적용 기간·실행 여부 |
| AI 평가 | 요구사항과 제출 증거의 부합 판단 | 오판·누락에 대한 사람 검토 |
| 감사 확정 | 감사인의 표본·질의·의견 | Assurance 밖의 독립 판단 |

이 표는 제품이 반환하는 공식 상태 모델이 아니라 조직이 감사 증거를 운영하기 위한 제안이다.

## 15+·4,000+·600+의 정확한 의미

15+는 출시 당시 지원하는 규제 프레임워크 수, 4,000+는 그 프레임워크에 걸친 컨트롤 수, 600+는 native scan 대상 AWS 리소스 유형 수다.[1] 각각 분모가 다르다. 여러 프레임워크가 같은 통제 목적이나 증거를 공유할 수 있으므로 4,000+를 서로 독립적인 통제 4,000개로 해석할 수 없다. Native scan의 600개 리소스 유형 밖에는 사용자 정의 애플리케이션과 미지원 구성이 남는다.

또 카탈로그 크기는 지원 범위를 나타내고 통제 효과는 별도 검증이 맡는다. “4,000+ 컨트롤 지원”을 “4,000개 통제를 통과했다”로 바꾸면 사실이 달라진다. “600+ 리소스 유형”도 고객 환경에서 600개 유형이 발견됐거나 정상 판정 건수와는 다른 범위 지표다. 이 수치는 공급자 발표의 범위 지표이며 독립 감사 결과, 준수율, 감사 기간 단축률을 말하지 않는다.

프레임워크 매핑은 중복을 줄이는 데 유용하다. 하나의 증거를 관련된 여러 컨트롤에 연결할 수 있지만, 프레임워크마다 목적·표현·표본 기간이 다를 수 있다. 공통 증거가 있다고 해서 요구사항 전체가 충족되는 것은 아니며 프레임워크별 추가 조건은 그대로 남는다. 조직의 control owner는 공통 통제와 프레임워크별 추가 조건을 별도 필드로 관리해야 한다.

## 평가 주기와 증거 시점

Assurance assessment는 온디맨드로 실행할 수 있고, 자동 실행은 프레임워크마다 Daily(`SCHEDULED`) 또는 Continuous(`CONTINUOUS`) mode를 선택한다. 기본값은 Daily다. Continuous mode는 변경이 감지될 때 적용 가능한 control을 다시 평가하고 daily assessment를 실행하지 않는다.[2][3] 평가 빈도를 높여도 원천 데이터의 시간 해상도보다 정확해지지는 않는다. Continuous mode에도 짧은 cooldown과 trigger 범위가 있으며, 문서 증거는 작성·승인·효력 시작일이 따로 있다.

감사 원장에는 최소한 `control`, `resource`, `account`, `region`, `observed_at`, `effective_period`, `collector`, `evidence_hash`, `assessment_result`, `reviewer`를 남기는 편이 좋다. 최신 상태와 감사 대상 기간의 상태를 혼동하지 않기 위해서다. 현재 green인 설정이 지난 분기 내내 green이었다는 것을 자동으로 증명하지는 않는다.

Assessment 결과가 바뀌면 원인을 분류한다. 실제 구성 변경인지, 프레임워크 개정인지, 수집기 변경인지, 리소스 범위 변경인지 구분하지 않으면 동일한 red 상태가 전혀 다른 조치로 이어질 수 있다. 서비스의 권고는 출발점이고, 변경 승인과 예외 수용은 조직 절차에 남겨야 한다.

## 계정·리전 inventory로 평가 범위를 증명한다

Assurance는 AWS Organizations를 활용한 다중 계정과 다중 리전 평가를 지원한다.[1] 그러나 환경을 만들기만 해서는 평가가 시작되지 않는다. 설정 문서는 environment가 리소스 발견과 평가의 최상위 단위이며 생성 자체로 평가 또는 평가 비용이 발생하지 않는다고 설명한다. Service-linked role과 이를 만들 `iam:CreateServiceLinkedRole` 권한은 필수다. Organizations trusted access는 **조직 environment를 만들 때만** 필요하다. Security Hub CSPM은 필수 전제가 아니라, 사용 중이면 Assurance가 finding을 증거로 읽을 수 있는 **선택적 evidence input**이다.[4]

도입 시 계정 inventory와 Assurance 환경의 범위를 대조해야 한다. 새 계정이 Organizations에 들어왔지만 평가 대상에 포함되지 않았거나, 인수한 계정의 리전이 빠졌다면 대시보드 비율은 좋아 보여도 실제 범위는 불완전하다. 삭제·정지 계정, sandbox, shared service account를 어떻게 처리할지도 명시한다.

리전 역시 서비스 가용 리전과 평가 대상 리전에 각각 목록을 둬야 한다. 출시 시 서비스는 버지니아 북부, 오리건, 시드니, 도쿄, 아일랜드에서 제공된다. 이 목록은 Assurance 서비스 제공 지점 다섯 곳을 뜻하며, 모든 고객 리소스의 위치나 평가 범위를 자동으로 나타내지 않는다. 데이터 보관, 전송, 암호화 키 위치는 대상 조직의 규제 조건과 함께 확인한다.

## 설정 단계에서 생기는 권한 경계

Assurance가 리소스를 발견·평가하려면 `AWSServiceRoleForAssurance` service-linked role과 이를 생성할 `iam:CreateServiceLinkedRole` 권한이 필요하다. 조직 environment를 선택한 경우에만 AWS Organizations trusted access를 활성화해 member account 역할 생성 경로를 열어야 한다.[4] 계정 단위 environment에 조직 trusted access를 보편적 필수 조건으로 적용하지 않는다. Security Hub CSPM finding을 증거로 함께 쓰고 싶을 때만 해당 선택적 통합과 읽기 경로를 구성한다. 필수 역할 생성 실패나 SCP 제한이 있으면 “평가 결과 없음”이 “문제 없음”처럼 보이지 않도록 별도 상태로 표시해야 한다.

기본 저장 암호화에는 AWS owned key를 사용한다. 문서는 키 통제나 감사가 필요할 때 customer managed key를 구성할 수 있다고 설명한다.[4] CMK를 선택하면 key policy, rotation, 삭제 대기, cross-account 접근이 Assurance 가용성에 미치는 영향도 운영 책임이 된다.

MCP server로 AI assistant와 agent가 readiness, assessment result, evidence를 조회할 수 있다.[1] 이 통합은 읽기 편의를 높이지만, 채팅 답변이 감사 기록의 원본이 되어서는 안 된다. agent가 요약한 finding은 원래 assessment ID와 증거 위치로 되돌아갈 수 있어야 하며, 민감한 정책 문서가 모델 경로로 전달되는 범위도 검토해야 한다.

## RACI로 서비스 평가와 최종 판단의 주체를 밝힌다

Assurance 도입의 가장 중요한 산출물은 대시보드가 아니라 책임표다.

- **서비스**: 발견, 매핑, 기술 증거 수집, 제출 증거 평가, 권고 제공
- **control owner**: 통제 설계, 적용 범위, 예외와 개선 승인
- **security/platform team**: 수집 권한, 계정·리전 coverage, 구성 변경
- **GRC team**: 프레임워크 해석, 증거 품질, 감사 package 준비
- **auditor/legal/compliance expert**: 독립 판단, 의견, 법적 해석

이 구분이 없으면 AI 평가 결과가 사실상 법률 판단으로 승격되거나, 기술 팀이 비기술 통제의 운영 효과까지 책임지는 문제가 생긴다. AWS FAQ도 Assurance가 15+ 프레임워크와 custom framework를 지원하며 기술·비기술 컨트롤을 평가한다고 설명한다. 그렇더라도 고객의 최종 준수 책임은 그대로 유지된다.[5]

## 실패를 green으로 보지 않는 운영 규칙

다음 상태를 명시적으로 구분해야 한다.

1. **pass**: 정의된 증거와 평가 시점에서 요구조건 충족
2. **fail**: 요구조건 불충족
3. **not applicable**: 검토된 사유로 적용 제외
4. **not assessed**: 권한, 범위, 데이터 부족으로 평가되지 않음
5. **stale**: 증거 유효기간 또는 대상 기간이 지남
6. **needs human review**: AI 평가만으로 확정하지 않음

서비스의 실제 UI 용어와 별개로 내부 원장에서 이 의미를 보존하면 누락을 통과로 오인하는 위험을 줄일 수 있다. 특히 비기술 컨트롤의 문서 업로드 실패, member account role 오류, 새 리전 누락은 fail-closed하게 감사 준비 backlog로 올려야 한다.

60일 무료 평가판은 상용 상태와 별개의 가격 조건이며, 공식 FAQ는 이 평가판이 2027년 1월 30일 중단된다고 명시한다.[5] 시작 시점에 따라 60일 전체를 사용할 수 있다고 가정하지 말고 현재 eligibility와 남은 기간을 확인해야 한다. 무료 기간이 끝난 뒤 평가 mode, 변경 빈도, 계정 수, 증거 저장, 운영 인력까지 포함한 비용을 계산해야 한다.

## AI 평가를 감사 증거와 함께 보존하는 법

비기술 컨트롤의 제출 문서를 AI가 평가했다면 결과 문장만 보관해서는 재검토가 어렵다. 입력 artifact의 version과 hash, 적용한 framework·control version, 평가 시점, 결과, 근거 passage, 사람이 내린 최종 disposition을 함께 묶어야 한다. 정책 문서가 개정되거나 framework mapping이 바뀌면 과거 결과를 현재 결과처럼 덮어쓰지 말고 새로운 평가 record를 만든다.

Remediation recommendation도 실행 명령과 같은 승인을 받게 한다. 어떤 resource를 바꾸라는 권고가 기술적으로 맞더라도 availability, 비용, 계약, 예외 승인까지 고려한 최종 change는 고객 책임이다. 권고 수락, 수정 수락, 위험 수용, 오탐 판정의 네 경로에 각기 다른 disposition을 부여하면 “AI가 지적했으니 자동 수정했다”와 “감사인이 요구했다”가 섞이지 않는다.

감사인에게 내보내는 package에는 dashboard screenshot보다 원본 evidence와 provenance가 중요하다. Screenshot은 시점의 요약일 뿐 수집 대상, 누락 계정, 평가 logic을 재현하지 못한다. Control별 evidence manifest와 변경 이력을 함께 제공하고, Assurance 결과가 공급자 서비스의 평가라는 점을 명시해야 독립 감사 절차와 충돌하지 않는다.

## Assurance 승인 전에 닫을 항목

- 적용 프레임워크와 감사 대상 기간을 명시한다.
- Organizations 계정 inventory와 실제 평가 환경을 대조한다.
- 기술·비기술 컨트롤마다 비기술 증거의 owner와 갱신 주기를 정한다.
- 자동 평가 결과에서 원본 증거와 관찰 시점으로 역추적할 수 있게 한다.
- `not assessed`, `stale`, 권한 오류를 pass 분모에서 제외한다.
- AI 권고와 감사인 판단을 별도 필드로 저장한다.
- MCP를 쓸 때 원본 assessment 링크와 민감정보 경계를 유지한다.
- 무료 평가판 eligibility·2027년 1월 30일 중단 시점·유료 전환 비용과 서비스 가용 리전을 포함해 운영 승인을 받는다.

이 체크리스트는 공개 자료를 바탕으로 한 운영 제안이며 특정 조직의 감사 결과와 구별되는 일반 운영 제안이다.

공개 자료에는 평가 완료 시간, finding 갱신 지연, 대규모 조직의 처리량이나 감사 기간 단축률이 없다. 편의성은 “컨트롤 수” 대신 `증거 수집·정규화·검토에 든 사람 시간`, `stale/not assessed 비율`, `finding 생성부터 owner 배정까지 걸린 시간`으로 전후 비교한다. 빠른 평가 주기는 원천 증거가 늦거나 사람이 검토하지 못하면 실제 감사 준비 시간을 줄이지 못한다.

공식 FAQ는 사용량을 Assurance Processing Unit(APU)으로 과금한다고 명시한다. 1 APU는 100개 리소스에 걸친 control assessment 1회이고 단가는 $0.10이며, evidence storage는 월 $0.05/GB다.[5] 따라서 월 assessment 비용은 control과 실행 회차별로 `ceil(그 회차에서 평가한 리소스 수 / 100)`을 합산한 APU 수에 `$0.10`을 곱해 재현한다. 온디맨드 실행과 Daily 실행뿐 아니라 Continuous mode에서 변경 감지로 발생한 control 재평가도 APU를 사용하므로, 리소스·증거 변경 빈도가 비용 변수가 된다.[3] 여기에 월평균 evidence GB에 `$0.05`를 곱한 저장 비용을 더한다. 즉 핵심 서비스 월 비용은 `Σ(control별·실행별 ceil(평가 리소스/100)) × $0.10 + 월평균 evidence GB × $0.05`다. CMK·Security Hub 같은 선택 통합, export 목적지와 로그·전송, 비기술 증거 준비·검토 인건비는 인접 비용으로 별도 계상한다. Pilot은 현재 무료 평가판 eligibility와 2027년 1월 30일까지 남은 기간 안에서 한 프레임워크와 대표 계정군으로 제한한다. 대상 inventory 누락 0건, `not assessed` owner 지정 100%, 증거 준비 시간 목표, 예상 유료 총액이 기존 GRC 예산 이하라는 조건을 모두 만족할 때만 확대한다.

## 결론: Assurance는 증거 파이프라인이다

AWS Assurance GA의 가치는 15+ 프레임워크 숫자 자체보다 기술·비기술 컨트롤을 하나의 감사 준비 workflow에 연결하는 데 있다. 자동 수집은 기술 컨트롤에서 강하고, 비기술 컨트롤은 고객 artifact와 사람의 책임을 계속 요구한다. 4,000+ 컨트롤과 600+ 리소스 유형은 카탈로그 범위이지 준수율이나 감사 성공률과는 다른 카탈로그 지표다.

따라서 성공 기준은 “대시보드가 green인가”가 아니라 “모든 대상 계정·리전·기간에 대해 증거의 출처와 시점을 설명할 수 있고, 미평가 상태를 숨기지 않으며, 감사인 판단과 서비스 평가를 각각 보존했는가”다. Assurance를 추적 가능한 증거 파이프라인으로 운영할 때 GA의 의미가 정확해진다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-assurance-ga/
[2] https://docs.aws.amazon.com/assurance/latest/userguide/what-is-service.html
[3] https://docs.aws.amazon.com/assurance/latest/userguide/frameworks.html
[4] https://docs.aws.amazon.com/assurance/latest/userguide/setting-up.html
[5] https://aws.amazon.com/assurance/faqs/

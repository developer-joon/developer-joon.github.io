---
title: 'AWS Emulator 실전 검증: 로컬 통과를 운영 안전으로 착각하지 않는 법'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/인프라"]
description: 'AWS Emulator가 빠르게 검증할 수 있는 API 모양과 워크플로를 분리하고, IAM·정책·계정·리전 경계는 실AWS 이중 게이트로 남기는 테스트 전략을 정리한다.'
featured_image: 'https://picsum.photos/seed/aws-emulator-local-fidelity-test/1600/900'
tags: [aws, aws-emulator, local-testing, integration-test, iam, cloud-infrastructure]
---

![햇빛 스미는 숲속에 서 있는 어린 사슴](https://picsum.photos/seed/aws-emulator-local-fidelity-test/1600/900)

AWS Emulator는 AWS CLI와 SDK가 호출하는 로컬 HTTPS endpoint를 제공한다. 애플리케이션 코드를 크게 바꾸지 않고 S3, DynamoDB 같은 API를 반복 호출할 수 있고, AWS 계정 없이 개발 머신이나 CI에서 사용할 수 있다. 2026년 11월 11일 정식 제공됐으며 Linux package, macOS·Windows용 자체 build Docker image, Rust SDK용 embedded mode를 지원한다.[1] 배포를 기다리지 않고 실패를 짧은 주기로 재현한다는 점은 분명한 이점이다.

그러나 로컬에서 같은 SDK method가 성공했다고 해서 AWS에서 같은 권한, 계정 격리, 리전 동작까지 확인된 것은 아니다. AWS도 Emulator를 production workload나 보안 시험에 사용하지 말라고 명시한다. 리소스는 memory에만 있고 종료하면 사라지며, 장시간 실행과 load test도 검증 범위가 아니다.[2] 따라서 올바른 질문은 “실AWS를 대체할 수 있는가”가 아니라 “어떤 실패를 로컬로 앞당기고, 어떤 실패는 실AWS에 남겨야 하는가”다.

## API shape: 가장 먼저 당겨올 수 있는 계약

로컬 게이트의 첫 책임은 **요청과 응답의 모양**을 검사하는 것이다. SDK 직렬화, required field, type, pagination 처리, 오류 분기, retry 조건처럼 network 경계에서 드러나는 문제는 배포 전에 잡을 가치가 크다. 구현되지 않은 operation은 HTTP 501과 `NotImplemented`를 반환하므로, 조용히 성공한 것처럼 지나가기보다 coverage gap을 즉시 드러낼 수 있다.[3]

다만 “API model이 있다”와 “서비스 동작이 완전히 같다”는 다른 주장이다. AWS의 fidelity test는 SDK로 workflow를 실행해 status code, 결과 상태, side effect, 정확한 오류를 비교한다. 서비스별 점수는 통과한 test 수를 전체 test 수로 나눈 release snapshot이다. Test set version이 다르면 점수를 직접 비교할 수 없고, 새로운 test가 추가되면 제품이 개선돼도 비율은 내려갈 수 있다. 현재 문서도 control plane이 가장 가깝고 data plane, CloudFormation, Terraform, AWS CDK 지원은 서비스마다 다르다고 밝힌다.[3]

그래서 팀의 local suite는 fidelity 숫자 하나를 승인 도장으로 쓰지 말아야 한다. 실제로 쓰는 operation, 오류, pagination, retry만 별도 inventory로 만들고 Emulator release와 evaluation-suite version을 함께 기록해야 한다. 알려지지 않은 빈 영역을 높은 평균 점수가 가려서는 안 된다.

## Workflow: 단일 호출보다 상태 전이를 본다

API shape 검사는 한 호출의 문법을 다룬다. Workflow 검사는 여러 호출 사이의 상태 전이를 다룬다. 예를 들어 `CreateTable → PutItem → GetItem → DeleteTable` 흐름이라면 생성 직후의 상태, 중복 생성 오류, 없는 key 조회, cleanup 실패까지 하나의 case로 묶는다. S3라면 bucket 생성만 확인하지 말고 object 업로드, 목록, 다운로드, 삭제와 재시도를 함께 본다.

여기서 성공 기준은 “마지막 응답이 200”이 아니다. 각 단계의 response field, 예상 side effect, 실패 시 cleanup 결과를 모두 assert해야 한다. 독립 test가 같은 emulator process를 공유하면 이전 리소스가 다음 case를 통과시킬 수 있으므로 case마다 고유 이름을 쓰고, process mode에서는 suite 종료 뒤 재시작해 clean state를 확인한다. Rust embedded mode라면 instance별 state가 분리된다는 특성을 병렬 test isolation에 활용할 수 있다.[1]

반대로 memory capacity, sustained throughput, quota, eventual consistency의 실제 시간 분포, 장애 복구는 로컬 workflow 성공으로 판단하지 않는다. Emulator 문서는 host 자원에 의존하고 load test나 장시간 사용을 검증하지 않았다고 선을 긋는다.[2] 로컬 workflow gate는 빠른 기능 회귀용이지 성능과 내구성의 대리 지표가 아니다.

## IAM과 정책: 통과가 가장 위험한 거짓 양성이 되는 구간

IAM과 resource policy는 API shape와 분리해야 한다. Emulator가 자체 key로 서명된 요청을 받았다는 사실은 AWS authorization 결과를 재현했다는 뜻이 아니다. 공식 보안 문서는 IAM policy와 permissions boundary, S3 bucket policy 같은 resource-based policy, KMS key policy, 기타 보안 통제를 Emulator로 시험하지 말라고 명시한다. 자체 key로 서명된 요청은 거부하지 않으며, AWS에서 거부될 요청이 로컬에서는 성공할 수 있다.[4]

따라서 local test에서는 “호출 코드가 credentials provider와 SigV4 경로를 사용한다”까지만 확인한다. “이 role은 이 bucket만 읽을 수 있다”, “이 KMS key는 특정 principal만 decrypt할 수 있다”, “permissions boundary가 escalation을 막는다”는 판정은 실AWS로 보낸다. 특히 positive case만 두면 과도한 권한을 발견하지 못한다. 허용돼야 할 principal과 거부돼야 할 principal을 짝으로 만들고, 거부 case의 error code와 CloudTrail event까지 확인해야 한다.

Local environment 자체의 위험도 따로 관리한다. 실제 AWS credential을 test process에서 제거하고, endpoint 변수를 test runner와 같은 script에서 설정한다. 기본 listen 주소를 외부에 열지 않고 production data를 넣지 않는다. Emulator가 실행하는 function code는 host user 권한으로 file을 읽거나 바꿀 수 있으므로 신뢰하지 않는 코드를 sandbox로 착각해서도 안 된다.[4]

## 계정과 리전: namespace가 곧 격리는 아니다

Emulator는 요청에 어떤 account ID와 Region이 들어와도 받을 수 있지만 리소스를 account나 Region별로 격리해 유지하지 않는다. 공식 문서는 한 instance에서 하나의 account와 하나의 Region만 사용하고, 여러 Region을 시험하려면 port가 다른 instance를 각각 실행하라고 안내한다.[2] 이 방법은 test data 충돌을 줄일 뿐 cross-account trust나 cross-Region 동작을 재현하지는 않는다.

또한 fidelity test는 global service를 제외하면 `us-west-2`에서 검증된다. 특정 Region의 service availability, endpoint 차이, quota, replication lag는 그 점수에 포함되지 않는다.[2][3] ARN parsing이나 Region 선택 분기는 로컬에서 검사할 수 있지만, STS assume-role chain, organization boundary, resource policy의 account 조건, multi-Region replication과 failover는 실AWS case로 남겨야 한다.

여기서 흔한 실패 모드는 가짜 account ID를 두 개 넣고 tenant isolation이 검증됐다고 결론 내리는 것이다. 같은 in-memory state를 보는 두 label은 두 AWS account가 아니다. 계정 경계 test는 실제로 분리된 test account와 제한된 role을 사용하고, 잘못된 account에서 접근했을 때 반드시 실패하는 negative case를 포함해야 한다.

## 제안 fixture: 로컬에서 실패를 빠르게 분류한다

다음 fixture는 이 글을 위해 실행한 결과가 아니라 **도입 전 검토용 제안**이다. 팀의 실제 service와 operation에 맞게 축소한 뒤, pinned Emulator release와 evaluation-suite version으로 실행해야 한다.

| Case | 로컬 판정 | 실AWS로 넘길 판정 |
|---|---|---|
| DynamoDB 생성·쓰기·조회·삭제 | request shape, state transition, 오류 분기 | quota, 실제 consistency·latency, IAM deny |
| S3 업로드·목록·삭제 | SDK wiring, pagination, cleanup | bucket policy, KMS policy, cross-account access |
| 잘못된 parameter | validation error code와 message | 리전·서비스별 실제 차이 |
| 재시도 가능한 오류 | application retry와 idempotency 처리 | throttling 분포, quota와 backoff 적정성 |
| 두 Region label 사용 | Region 선택 code와 ARN parsing | 리소스 격리, replication, failover |

Run record에는 emulator commit 또는 release, fidelity-suite version, SDK version, Region label, 호출 operation, 결과 상태를 저장한다. `passed`, `not_implemented`, `behavior_mismatch`, `test_error`를 분리하고 501을 단순 실패에 섞지 않는다. Local pass는 “지정 workflow가 이 snapshot에서 일치했다”로만 읽고 보안, 부하, 완전 호환 보증으로 확대하지 않는다.

## 실AWS 이중 게이트: 기능과 경계를 따로 막는다

Production 승격 전에는 local suite 뒤에 실AWS 게이트 두 개를 둔다. 둘 중 하나라도 실패하면 배포를 멈추는 구조다.

**게이트 A — 최소 기능 canary.** 격리된 test account와 배포 대상 Region에 실제 infrastructure를 만들고, 핵심 create/read/update/delete workflow와 오류 path를 실행한다. IaC plan과 deploy, endpoint, service quota, cleanup을 확인하며 모든 리소스에 run ID와 만료 tag를 붙인다. 이 단계는 Emulator와 실AWS의 behavior mismatch, Region availability, 실제 control/data plane 연결을 찾는다.

**게이트 B — 권한과 경계 검증.** 허용 role의 positive case와 권한 없는 role·다른 account의 negative case를 같은 revision에 실행한다. IAM policy, permissions boundary, resource policy, KMS key policy, account·Region 조건을 검사하고 예상한 deny가 실제로 발생했는지 확인한다. CloudTrail에서 principal, action, resource, Region을 대조하고 cleanup role도 최소 권한인지 본다. 이 단계가 끝나기 전에는 local pass를 운영 안전 신호로 취급하지 않는다.

비용과 위험을 줄이려면 pull request마다 Emulator를 넓게 돌리고, 실AWS 게이트는 핵심 workflow와 security boundary에 집중한다. 하지만 비용 절감을 이유로 게이트 B를 생략하면 가장 위험한 거짓 양성을 그대로 production으로 보낸다. 반대로 모든 permutation을 실AWS에서만 돌리면 feedback이 느리고 test account가 불필요하게 복잡해진다. 두 환경은 대체 관계가 아니라 서로 다른 실패 영역을 맡는 조합이다.

## 결론: 로컬 통과의 의미를 좁힐수록 유용해진다

AWS Emulator의 가치는 AWS 전체를 laptop에 복제하는 데 있지 않다. SDK와 CLI wiring, API shape, 짧은 상태 전이, 알려진 오류 처리를 빠르고 반복 가능하게 확인하는 데 있다. Fidelity score도 서비스 전체 호환 인증서가 아니라 공개된 workflow test set의 release snapshot이다.

운영 안전은 다른 증거를 요구한다. IAM과 resource policy, KMS, account isolation, Region availability, quota, load와 장시간 동작은 실AWS에서 검증해야 한다. 각 환경의 합격 문구와 책임 범위를 시험 계획서에 미리 적어 두면, 결과를 보는 사람이 좁은 성공을 넓은 보증으로 확대하는 실수를 줄일 수 있다. Local gate가 빠른 회귀를 맡고 실AWS 기능 canary와 권한·경계 gate가 최종 승격을 막을 때, 팀은 속도를 얻으면서도 로컬 성공을 보안 보증으로 오해하지 않을 수 있다.

## Sources

[1] https://aws.amazon.com/blogs/aws/test-your-applications-against-aws-locally-with-aws-emulator/
[2] https://docs.aws.amazon.com/emulator/latest/userguide/what-is-service.html
[3] https://docs.aws.amazon.com/emulator/latest/userguide/fidelity.html
[4] https://docs.aws.amazon.com/emulator/latest/userguide/security.html

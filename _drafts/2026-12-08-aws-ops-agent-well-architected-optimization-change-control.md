---
title: "AWS Ops Agent와 Well-Architected 최적화: 추천 생성부터 변경 승인까지의 경계"
date: "2026-12-08 05:15:00 +09:00"
categories: ["클라우드"]
description: "Well-Architected 최적화의 분석·추천과 읽기 전용 Ops Agent specialist를 분리하고, 실행을 승인·검증 가능한 변경 관리 공급망으로 설계한다."
featured_image: "https://picsum.photos/seed/aws-ops-agent-well-architected-optimization-change-control/1600/900"
tags: [AWS, Ops Agent, Well-Architected, Change Control, SSM, IaC]
---

![주황색과 짙은 파란색이 대비되는 바위 지형을 위에서 내려다본 모습](https://picsum.photos/seed/aws-ops-agent-well-architected-optimization-change-control/1600/900)

AWS Ops Agent는 Well-Architected optimization과 통합해 비용, 보안, 복원력, 성능 전반의 추천을 보여준다. 서비스는 business goal, impact, effort에 따라 우선순위를 정하고, 지원되는 수정에는 AWS Systems Manager(SSM) runbook을 제공한다. CloudFormation, Terraform, AWS CDK 파일을 올려 IaC 관점의 추천을 받을 수도 있다.[1] 이 설명을 “Ops Agent가 아키텍처를 자동 수정한다”로 요약하면 중요한 책임 경계가 사라진다.

실제 구조는 추천 공급망에 가깝다. Well-Architected optimization profile이 계정과 리소스, IaC를 분석해 추천을 만들고, Ops Agent specialist는 선택한 profile의 추천을 읽고 설명한다. 변경은 운영자가 명령, console 절차, 지원되는 runbook을 별도 승인해 수행한다. 따라서 분석, 추천, 설명, 승인, 실행, 효과 검증을 서로 다른 상태로 관리해야 한다.

## 일반 제공 통합과 Beta 추천에 별도 검토 규칙을 둔다

Well-Architected optimization은 환경을 지속 분석하고 cost, security, performance, resilience에 걸쳐 resource, application, architecture 수준의 추천을 만든다. Application-level recommendation은 현재 beta이며, AWS는 다른 AI 생성 콘텐츠와 마찬가지로 조치 전에 충분히 검토하라고 명시한다.[2]

이 경계는 제목과 운영 정책 모두에 반영해야 한다. 통합 자체를 전부 preview라고 부르는 것도 부정확하고, 모든 추천을 동일한 안정성으로 간주하는 것도 부정확하다. 추천 record에는 최소한 level, 생성 시각, source profile, beta 여부, 검토자, 적용 상태를 남기는 편이 좋다. 이는 이 글이 제안하는 내부 필드이며 AWS의 공식 API 스키마라고 가정하면 안 된다.

또한 서비스는 goal-aligned prioritization과 cross-pillar impact, trade-off 설명을 제공한다.[2] “우선순위가 높다”는 값은 실행 승인과 같지 않다. business goal이 잘못 입력됐거나 application context가 오래됐다면 추천 순위도 현재 운영 현실과 어긋날 수 있다. 추천 생성 시점의 profile과 context snapshot을 변경 기록에 묶어야 하는 이유다.

## 네 단계의 권한 주체를 그린다

통합을 안전하게 설계하려면 권한을 하나의 “AWS 권한”으로 뭉치지 않는다.

1. **Profile 관리 권한**: 분석할 계정·리전·pillar·business goal을 정한다.
2. **추천 읽기 권한**: Ops Agent가 선택한 profile의 추천을 읽는다.
3. **변경 승인 권한**: 사람이 추천을 실제 변경으로 전환할지 결정한다.
4. **실행 권한**: CLI, console, CI/CD, SSM runbook이 대상 자원을 바꾼다.

Ops Agent specialist 문서는 이 통합이 데이터를 읽기만 하며 자원, profile, recommendation을 변경하지 않는다고 명시한다. 변경이 필요하면 명령이나 console 단계를 설명한다.[3] 즉 specialist 역할에 프로덕션 write 권한을 붙여 “향후 자동화”를 준비할 이유가 없다. 읽기 표면과 실행 표면을 구획하는 것이 현재 계약과 맞는다.

특히 IaC가 관리하는 자원은 console 또는 임시 명령으로 직접 고치면 drift가 생길 수 있다. 추천을 받은 뒤 변경 경로를 다음처럼 결정해야 한다.

- IaC 소유 자원은 repository 변경과 review를 통해 수정한다.
- 운영 중 긴급 조치는 incident change로 기록하고, 뒤이어 IaC를 조정한다.
- SSM runbook은 문서, parameter, 대상, IAM role, rollback을 검토한 뒤 승인한다.
- 추천 설명만 있고 자동화가 지원되지 않으면 수동 절차와 검증 기준을 작성한다.

이 규칙은 조직 변경 관리 설계이며 AWS가 자동 적용하지 않는다.

## Profile 범위가 추천의 관측 우주를 정한다

Well-Architected optimization은 profile에서 accounts, Regions, optimization pillars, business goals를 정의하고, 구성된 계정의 자원을 스캔해 추천을 생성한다.[2] Profile이 보지 않는 계정이나 application context가 추천에 자연스럽게 포함될 것이라 기대하면 안 된다.

지원 플랜도 접근 범위를 결정한다. 공식 quota 문서에 따르면 Developer와 Business는 접근할 수 없고, Business+, Enterprise On-Ramp, Enterprise Support, Unified Operations가 접근 가능하다. Business+는 profile 2개, profile당 application 7개와 account 500개, Enterprise On-Ramp는 profile 10개, application 30개, account 500개의 entitlement를 가진다. Enterprise Support와 Unified Operations는 profile 및 application의 commercial limit가 없고 profile당 account system limit는 1,000개다.[4]

이 수치를 “지원 플랜만 올리면 모든 환경을 분석한다”로 해석해서는 안 된다. Entitlement는 만들 수 있는 profile과 application 범위이고, 실제 profile에 어떤 계정·리전·pillar가 들어갔는지는 별도 구성이다. 대규모 조직은 profile 분할 기준과 application ownership을 사전에 정해야 한다.

## 계정·리소스·추천 한도를 용량 계획에만 사용한다

공식 quota에는 profile당 최대 1,000 accounts, account당 20,000 scanned resources, generation run당 30 recommendations, profile당 하루 5회 architecture review, 압축 upload 25MB 등이 포함된다. Scheduled recommendation generation의 같은 profile cooldown은 14일, on-demand generation은 7일이다.[4]

이 숫자들은 명확한 서비스 경계지만 추천 정확도나 처리 성능을 뜻하지 않는다.

- 20,000 resources를 스캔할 수 있다는 것은 모든 resource type을 완전 분석을 보장하지 않는다.
- 30 recommendations는 한 run의 출력 상한이며, 위험이 30개뿐임을 의미하지 않는다.
- 하루 5회 architecture review는 review 품질이나 completion time SLA로 사용할 수 없다.
- 25MB upload는 분석 가능한 시스템 복잡도의 척도가 될 수 없다.
- 1,000 accounts는 해당 규모에서 운영 부하나 noisy finding이 관리 가능하다는 증거로 쓸 수 없다.

운영 원장에는 `scan_scope`, `excluded_resources`, `generation_run`, `recommendation_count`, `truncated_or_deferred`를 따로 기록하는 방식을 고려할 수 있다. 추천 30개가 나왔을 때 다음 run에서 새로운 추천이 추가될 수 있으므로, 첫 결과를 전체 inventory로 간주하면 안 된다.[4]

## Profile hosting과 scan coverage는 다른 리전 개념이다

공식 리전 계약은 세 가지로 나눠 읽어야 한다. Well-Architected optimization profile은 16개 지원 리전에 host할 수 있고, profile은 모든 AWS 리전의 resources를 scan할 수 있다.[2] 이와 별도로 Ops Agent specialist는 문서에 열거된 15개 리전의 Agent Space에서 사용할 수 있으며, 선택한 profile은 Agent Space와 같은 리전에 있어야 한다.[3] Hosting 위치, scan 대상, specialist 배치 위치는 서로 대체할 수 없는 계약이다.

세 경계를 표로 정리하면 다음과 같다.

| 경계 | 의미 |
|---|---|
| Agent Space hosting Region | Ops Agent specialist를 추가하는 공간의 위치 |
| Profile hosting Region | 선택할 Well-Architected optimization profile의 위치 |
| Scan Region | Profile이 실제 자원을 분석하는 대상 리전 |

Profile과 Agent Space는 같은 리전에 있어야 하지만, profile은 hosting 위치와 관계없이 모든 AWS 리전의 resources를 scan할 수 있다.[2][3] 따라서 “서울 자원을 분석하려면 반드시 서울에 profile을 둬야 한다”거나 “profile이 서울에 있으므로 서울 자원만 본다”는 설명은 둘 다 틀리다. 실제 specialist 배치 리전은 profile hosting 16개 리전과 specialist 지원 Agent Space 15개 리전의 교집합에서 고르고, target account에서 profile 생성과 specialist 선택이 실제로 가능한지도 확인한다.

리전 검토에서는 지원 목록만 보지 말고 대상 account에서 profile 생성과 specialist 선택을 확인해야 한다. 이 글은 실제 계정에서 profile이나 specialist를 만들지 않았으므로 특정 계정의 가용성을 실행 결과로 주장하지 않는다.

## 1~5개 Profile을 읽는 specialist의 의미

Ops Agent specialist는 선택한 1개에서 5개의 agent profile을 읽는다.[3] 여러 profile을 선택할 수 있다는 사실은 추천이 자동으로 중복 제거되거나 하나의 정답으로 병합됨을 의미하지 않는다. 같은 resource가 profile 두 개에 포함되거나 business goal이 다르면 우선순위가 충돌할 수 있다.

따라서 specialist 응답을 변경 ticket으로 옮길 때 다음 식별자를 보존해야 한다.

- source profile
- recommendation ID와 level
- 대상 account, Region, resource 또는 application
- 생성 run과 시각
- business goal과 pillar
- 예상 impact와 effort
- beta 여부

Ops Agent의 자연어 설명만 복사하면 어느 profile의 어느 추천인지 잃을 수 있다. 읽기 편한 요약과 감사 가능한 source identity를 함께 보존해야 한다.

데이터 처리 경계에도 두 계약이 있다. Well-Architected optimization은 AWS Support 서비스로서 profile과 recommendation을 저장하며, Ops Agent 데이터 처리와 독립된 계약으로 취급된다. Ops Agent는 추천을 읽고 자체 복사본을 유지하지 않지만, chat이나 investigation에 나타난 추천 내용은 Ops Agent 데이터가 된다.[3] Specialist를 제거해도 Well-Architected optimization의 데이터가 삭제되지는 않는다.[3]

## 추천을 변경 거래로 바꾸는 게이트

추천을 실행할 때는 idempotent한 변경 거래로 다루는 편이 안전하다. 내부 change record에 `(account, resource, recommendation_id, target_version)` 같은 안정된 business key를 두고, 요청 내용 hash는 비교 속성으로 둔다. 같은 추천을 재시도할 때 중복 변경을 막고, 내용이 달라졌다면 충돌로 처리하기 위함이다.

제안하는 상태 흐름은 다음과 같다.

- `DISCOVERED`: profile에서 추천을 읽음
- `TRIAGED`: 적용 대상과 소유자를 확인함
- `APPROVED`: 변경·rollback·검증 계획을 승인함
- `APPLYING`: 승인된 경로로 변경 중
- `VERIFYING`: 구성과 데이터 plane 효과를 읽어 확인 중
- `COMPLETED`: 목표와 회귀 검사를 충족함
- `ROLLED_BACK`: 원래 상태와 기능 경로를 복원함
- `REJECTED`: 적용하지 않기로 근거를 남김

이 상태는 조직 내부 제안이며 AWS 공식 status로 제시하지 않는다. 중요한 것은 SSM runbook 실행 성공이나 CI pipeline green만으로 `COMPLETED`가 되지 않게 하는 것이다. Desired configuration, 실제 resource state, application traffic, 관측 지표를 모두 확인해야 한다.

## SSM Runbook 실행에도 변경 승인을 요구한다

발표는 지원되는 수정에 ready-to-use SSM runbook을 제공한다고 설명한다.[1] “ready-to-use”는 조직의 프로덕션 정책에 자동 승인을 의미하지 않는다. 실행 전에 다음을 검토해야 한다.

1. Runbook document와 version을 pin했는가.
2. 입력 parameter와 대상 resource가 정확한가.
3. Automation role이 필요한 작업보다 넓지 않은가.
4. 동시성, error threshold, maintenance window가 서비스 SLO와 맞는가.
5. 실행 후 확인할 데이터 plane 조건이 있는가.
6. Rollback이 문서에만 있는가, 실제로 왕복 시험했는가.

특히 rollback은 old → new → old → new 전체 왕복을 비프로덕션에서 확인하는 것이 좋다. “되돌리는 명령이 있다”와 “기존 구성·프로세스·외부 상태·실제 트래픽이 복원된다”는 다른 증거다. 이 글에서는 runbook을 실행하지 않았으므로 위 목록은 검증안이다.

## IaC Architecture Review의 경계

CloudFormation, Terraform, AWS CDK 업로드를 이용한 architecture review는 repository review에 유용한 입력이 될 수 있다.[1] 하지만 upload 범위가 전체 배포와 동일한지 확인해야 한다. 생성 산출물, 외부 module, parameter store, runtime configuration, 수동 자원은 파일 묶음에 없을 수 있다.

따라서 recommendation을 PR에 반영할 때는 다음 경계를 명시한다.

- 어떤 commit과 archive를 분석했는가.
- 압축 파일에 포함되지 않은 module과 secret reference는 무엇인가.
- 분석 시점의 deployed state와 repository state가 일치하는가.
- 추천이 beta application-level인지, resource 또는 architecture-level인지.
- 변경 후 plan과 실제 apply 결과를 어떻게 대조할 것인가.

파일 분석 결과만으로 현재 프로덕션 상태를 단정하지 않는다. 반대로 live scan 결과만으로 IaC source의 의도를 추정하지 않는다. 두 경로를 같은 change record에서 연결해야 drift를 관리할 수 있다.

## 예상 impact와 실현 결과를 같은 원장에서 대조한다

추천에는 impact, effort, trade-off, cross-pillar effect가 포함될 수 있다.[2] 그러나 dollar impact, savings potential, risk severity, 우선순위는 서비스가 만든 추정 또는 분류다. 실제 절감액, 가용성 향상, latency 개선은 변경 전후의 workload evidence로 측정해야 한다.

효과 원장에는 최소 다음 구분이 필요하다.

- `estimated_impact`: 추천 생성 시 서비스가 제시한 값
- `approved_scope`: 실제 승인된 resource와 변경
- `realized_measurement`: 변경 후 정해진 기간에 관찰한 값
- `counter_signal`: 오류율, latency, 보안 예외 등 악화된 지표
- `measurement_window`: 비교 기간과 workload 조건

이 필드도 내부 제안이다. 추천을 완료 처리했다는 사실을 실현된 절감이나 신뢰성 향상으로 보고하지 않게 하는 것이 목적이다.

## 추천 triage 시간과 총비용을 별도 원장으로 잰다

제품이 약속하는 운영 편의는 여러 profile의 추천을 chat과 investigation에서 설명하고, goal·impact·effort 순으로 triage하며, 지원되는 수정에 runbook이나 IaC guidance를 연결하는 데 있다.[1][2][3] 그러나 추천 생성시간, 사람이 절약한 triage 시간, 추천 정확도, 변경 후 latency·가용성 개선 수치는 공개되지 않았다. pilot에서는 추천 생성부터 소유자 지정까지의 시간, 사람이 source profile과 resource를 확인하는 시간, 중복·부적합 추천 비율, 승인부터 검증까지의 시간을 기존 review와 비교한다. 30개 출력 상한에 닿은 run은 전체 검토 완료로 계산하지 않는다.

공식 발표는 WA optimization이 Business+, Enterprise 계열, Unified Operations 지원 플랜에 추가 비용 없이 포함된다고 설명한다.[1] 이는 지원 플랜 자체와 변경 실행 비용까지 0이라는 뜻이 아니다. `월 증분 비용 = 필요한 Support plan 차액 + 추가 profile·review 운영시간 + 승인된 SSM·IaC·수동 변경의 실제 서비스 비용 + 효과 측정·로그 보존 비용`으로 추산한다. 이미 적격 플랜을 쓰면 첫 항은 0일 수 있지만 청구 계약으로 확인해야 한다. Beta application recommendation 재검토, 1~5개 profile의 중복 triage, migration 중 기존 architecture review 병행 노동도 비용 원장에 넣는다. 공식 자료가 항목별 가격을 주지 않은 부분은 임의 단가 대신 `unknown` 또는 청구서 실측값을 사용한다.

설정 편의도 전제조건을 가진다. 적격 Support plan, 최소 한 profile, profile을 읽을 IAM identity 권한, 같은 리전의 Agent Space, 1~5개 profile 선택이 필요하다.[3] 제거하면 specialist는 profile을 더 읽지 않지만 WA optimization의 profile과 recommendation은 삭제되지 않는다.[3] 따라서 rollback은 specialist 제거, 변경 gate에서 추천 입력 제거, 기존 review 절차 복원, chat·investigation에 복사된 추천 데이터의 보존 검토까지 포함해야 한다. Profile 자체 삭제를 specialist 제거의 자동 결과로 기대하면 안 된다.

## 채택 판단: 읽기 전용 추천과 실행 성공을 분리한다

**pilot**은 적격 Support plan이 있고, same-Region Agent Space와 profile을 구성할 수 있으며, 추천 실행을 기존 IaC·SSM change control로 보낼 팀에 적합하다. 한 application과 최대 두 profile로 시작해 최소 20개 추천을 검토한다. 추천의 95% 이상이 source profile·run·resource로 추적되고, 모든 Beta 추천이 사람 검토를 거치며, 승인된 변경은 rollback 계획과 data-plane 검증을 100% 남기고, triage 순절감이 양수이며 월 증분 비용이 승인 예산 안이면 해당 범위에 채택한다. 이는 AWS가 보장한 정확도가 아니라 조직의 exit criterion이다.

**기다려야 하는 경우**는 Developer·Business plan이라 접근할 수 없거나, 16개 profile hosting 리전과 15개 specialist 지원 Agent Space 리전의 교집합에서 같은 리전 배치를 구성할 수 없거나, target account에서 profile 생성 또는 specialist 선택이 가능하지 않거나, 추천을 자동 실행으로 바로 연결하려 할 때다. 채택 후 출처를 찾을 수 없는 추천이 5%를 넘거나, rollback이 실패하거나, 생성 상한 때문에 high-risk finding이 누락된 정황이 나오면 specialist를 gate에서 제거하고 기존 수동 review로 복귀한다.

## Well-Architected 추천을 변경 거래로 넘기는 조건

AWS Ops Agent와 Well-Architected optimization 통합의 장점은 여러 profile의 교차 필러 추천을 운영 대화와 investigation에서 읽고 설명할 수 있다는 데 있다. 그러나 specialist는 읽기 전용이며, 자원·profile·recommendation을 변경하지 않는다. Application-level recommendation은 beta이고, 지원 플랜·profile entitlement·scan quota·generation limit는 분석 범위를 제한하며, profile과 Agent Space의 리전 계약은 specialist 배치 위치를 제한한다.

따라서 도입의 완성 조건은 추천 표시에서 끝나지 않는다. **어느 profile과 run에서 나온 추천인지 보존하고, beta와 일반 추천을 구분하며, 실행을 IaC·SSM·수동 변경의 승인 경로로 넘기고, 실제 resource와 data plane을 읽어 검증하고, 추정 impact와 실현 결과를 구별하는 것**이 완성 조건이다. 이 공급망이 있어야 Ops Agent의 편리한 설명이 통제되지 않은 자동 변경으로 변하지 않는다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/well-architected-optimization/
[2] https://docs.aws.amazon.com/wellarchitected/latest/userguide/optimization.html
[3] https://docs.aws.amazon.com/devopsagent/latest/userguide/specialists-well-architected-optimization.html
[4] https://docs.aws.amazon.com/wellarchitected/latest/userguide/optimization-quotas.html

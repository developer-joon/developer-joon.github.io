---
title: "AWS Ops Agent Constellations: 팀 간 인시던트 라우팅과 신뢰 경계 설계"
date: "2026-12-08 05:10:00 +09:00"
categories: ["클라우드"]
description: "Constellations를 거대한 공유 에이전트가 아니라 방향성이 있는 인시던트 라우팅 그래프로 보고, whole-space 권한과 handoff 한계를 설계한다."
featured_image: "https://picsum.photos/seed/aws-ops-agent-constellations-incident-routing-trust-boundary/1600/900"
tags: [AWS, Ops Agent, Constellations, Incident, IAM, SRE]
---

![어두운 공간에서 사람이 불꽃으로 커다란 원형 궤적을 만들고 있다](https://picsum.photos/seed/aws-ops-agent-constellations-incident-routing-trust-boundary/1600/900)

AWS Ops Agent Constellations는 여러 팀의 Agent Space를 연결해 하나의 교차 팀 조사를 조정하는 기능이다. Lead Agent Space는 incident commander 역할을 하고, member Agent Space를 참여시켜 소유 자원을 조사하게 하며, 각 팀은 자기 공간의 skills, memories, capabilities, permissions를 계속 관리한다.[1] 이 설명만 보면 여러 에이전트가 자연스럽게 협업하는 기능처럼 보이지만, 운영 설계에서 더 중요한 것은 **누가 누구의 조사·저널·자산을 읽을 수 있는가**다.

Constellation은 모든 공간을 합친 전역 super-agent로 동작하지 않는다. 공식 문서는 constellation을 Agent Space 사이의 직접 연결 집합으로 정의한다. 공간마다 계정 접근, 통합, 사용자, 학습 지식, skill, memory, capability, permission이 남고, 연결을 통해 허용된 작업만 상대 공간에 수행한다.[2] 따라서 도입의 첫 산출물로 방향성과 권한을 표시한 incident-routing graph를 작성해야 한다.

## 토폴로지와 데이터 병합은 다른 개념이다

여러 팀이 같은 장애를 조사할 때 필요한 것은 소유권을 넘나드는 라우팅이다. 결제 서비스가 인증, 네트워크, 데이터베이스 팀에 의존한다면 결제 팀의 공간이 관련 팀을 호출하고 결과를 받을 수 있어야 한다. 그러나 이를 위해 각 팀의 메모리와 모든 데이터가 하나로 병합될 필요는 없다.

이 차이를 놓치면 두 가지 반대 방향의 오류가 생긴다. 첫째, “연결했으니 모든 공간이 같은 지식을 가진다”고 믿고 필요한 메시지와 자산 전달을 검증하지 않을 수 있다. 둘째, “공간별 소유권만으로 데이터 노출이 사라진다”고 믿고 연결 권한이 허용하는 조사·저널·자산 읽기를 놓칠 수 있다.

설계 문서에는 최소 세 층을 각기 그리는 편이 좋다.

- **소유권 그래프**: 어느 팀이 어떤 서비스와 Agent Space를 소유하는가.
- **의존성 그래프**: 서비스 요청과 장애 영향이 어느 방향으로 전파되는가.
- **권한 그래프**: 어떤 공간이 상대 공간에서 조사 생성, 메시지 전송, 조사·저널·자산 읽기를 할 수 있는가.

이 세 그래프는 같지 않다. 서비스 A가 B에 의존한다고 B가 A의 모든 조사 자산을 읽어야 할 이유는 없다. 반대로 incident commander가 기술적 의존성이 없는 보안 팀을 escalation 대상으로 가져야 할 수도 있다.

## lead/member와 consumer/dependency 화살표를 따로 그린다

Constellations에는 lead/member와 consumer/dependency 관계가 있다. Lead와 member는 상대방에 대해 조사 열기, 메시지 보내기, 조사·journal record·asset 읽기가 가능하다. Consumer는 dependency에 대해 같은 작업을 할 수 있지만, dependency는 consumer에 대해 이름과 설명만 읽을 수 있고 역방향 조사 열기·메시지·상세 읽기는 허용되지 않는다.[2]

이를 권한 방향으로 표현하면 다음과 같다.

| 관계 | 조사 열기 | 메시지 전송 | 조사·저널·자산 읽기 |
|---|---:|---:|---:|
| lead → member | 허용 | 허용 | 허용 |
| member → lead | 허용 | 허용 | 허용 |
| consumer → dependency | 허용 | 허용 | 허용 |
| dependency → consumer | 불허 | 불허 | 불허 |

마지막 행에서도 상대 공간의 이름과 설명은 읽을 수 있다.[2] 그러므로 “연결된 공간끼리는 대칭으로 모든 내용을 읽는다”는 설명도, “consumer/dependency는 완전히 단방향이라 역방향 정보가 전혀 없다”는 설명도 정확하지 않다.

Escalation은 별도의 IAM permission과 구별되는 agent behavior다. Member가 lead로 escalation할 때도 lead가 member를 engage할 때와 같은 작업을 사용하고, 실제 조사 중 어느 공간을 참여시킬지는 Ops Agent가 판단한다.[2] 따라서 연결 관계가 존재한다는 사실과 특정 장애에서 실제 handoff가 일어났다는 사실을 각각 감사해야 한다.

## 권한은 Agent Space 전체에 걸린다

가장 중요한 제약은 connection permission을 특정 incident나 asset에만 좁힐 수 없다는 점이다. 공식 문서의 constellation permission set에는 Agent Space 읽기, backlog task 생성·조회·목록·갱신, 메시지 전송, 실행 목록, journal record 목록, asset과 asset file 조회·다운로드 같은 작업이 포함된다.[2]

즉 “이번 장애의 특정 로그 한 개만 공유”하는 세밀한 grant로 이해하면 안 된다. 연결이 허용되면 관계 방향에 따라 상대 공간의 조사·저널·자산에 대한 whole-space 작업 범위가 생긴다. 그래서 연결 전 데이터 분류가 필요하다.

다음 질문에 답하지 못하면 연결을 보류하는 것이 낫다.

1. 상대 공간의 과거 조사에 고객 식별자나 보안 정보가 포함되는가.
2. Journal record와 asset에 원본 로그, 덤프, 구성 파일이 첨부되는가.
3. 연결 상대가 다른 계정이나 다른 AWS Organizations 조직에 속하는가.
4. 프로덕션 공간과 비프로덕션 공간이 같은 신뢰 등급인가.
5. 연결을 해지해도 이미 공유된 대화와 자산의 보존 정책이 명확한가.

공식 문서는 cross-Agent Space 호출에 등록된 IAM role을 사용하며 CloudTrail이 그 호출을 기록한다고 설명한다.[2] 이것은 중요한 감사 기반이지만, 로그 존재만으로 적절한 권한이었다는 결론을 내릴 수는 없다. 연결 승인, 실제 호출, 조사 목적, 자산 민감도, 종료 시각을 같은 원장에서 묶어야 한다.

## 계정·조직·리전 경계를 넘을 수 있다

Agent Space 두 개는 같은 계정, 서로 다른 계정, 심지어 서로 다른 AWS Organizations 조직에 있어도 연결할 수 있다. 서로 다른 AWS 리전에 있을 수도 있다.[2] 이 유연성은 중앙 SRE, 사업부, 인수된 조직, 공급자 운영팀 사이의 incident route를 만들 수 있게 한다. 동시에 조직 단위의 기본 신뢰를 넘어서는 연결이 생길 수 있다는 뜻이다.

연결 승인 원장에는 적어도 다음을 포함하자.

- 양쪽 Agent Space ARN과 소유 팀
- AWS 계정과 Organizations 조직
- 리전
- 관계 유형과 방향
- 예상 incident class
- 접근 가능한 데이터 분류
- 승인자와 만료일
- 정기 재검토 결과

이 원장은 내부 통제안이며 AWS가 자동 제공하는 새 데이터 모델로 제시하지 않는다. 특히 다른 조직과 연결할 때는 상대 IAM role의 유효성과 상대 조직에 대한 데이터 제공 허용을 별도 승인으로 취급해야 한다.

## 리전 가용성과 GovCloud 경계

Constellations는 상용 `aws` partition의 AWS 리전에 있는 Agent Space 사이에서 사용할 수 있고, AWS GovCloud (US)에서는 제공되지 않는다. 연결된 공간은 서로 다른 지원 상용 리전에 있을 수 있다.[2] AWS Ops Agent 자체 리전 문서는 기능별 가용성이 다를 수 있다고 경고하며 GovCloud에서는 일부 기능이 다르거나 제공되지 않는다고 설명한다.[3]

따라서 다중 리전 토폴로지를 설계할 때 “Ops Agent 지원 리전”과 “Constellations 사용 가능 리전”을 각각 확인한다. 서울 리전의 공간이 상용 지원 범위에 있더라도 상대 공간과 연결 권한, 계정 정책, 데이터 이동 검토까지 자동으로 해결되지는 않는다. GovCloud와 상용 partition을 하나의 constellation으로 잇는 설계는 공식 범위 밖이다.

리전 간 연결이 가능하다는 사실도 데이터 주권 승인을 대신하지 않는다. 조사 메시지와 asset이 어떤 서비스 경로로 처리·저장되는지, 조직의 지역 규칙과 맞는지는 별도 보안 검토가 필요하다. 공식 자료가 제공하지 않는 저장·전송 세부를 추정해 “모든 데이터가 원래 리전에만 남는다”고 단정해서는 안 된다.

## 하드 리밋을 그래프 설계에 반영한다

공식 문서화된 제한에는 Agent Space당 lead 하나, consumer 최대 100개, 같은 두 공간 사이 관계 하나, engagement 또는 escalation chain에서 최대 네 번의 handoff가 있다. 이러한 제한은 조정할 수 없다. 연결 자체도 console이나 AssociateService API로 만들 수 있지만 CloudFormation으로 생성할 수 없다.[2]

이 한계는 토폴로지 조건으로 반영해야 한다.

- **lead 하나**: 이중 incident commander를 같은 공간에 표현할 수 없다. 조직 개편이나 시간대별 지휘 모델은 별도 절차가 필요하다.
- **pair당 관계 하나**: 같은 두 공간을 lead/member이면서 consumer/dependency로 중복 표현할 수 없다. 주된 라우팅 의미를 선택해야 한다.
- **handoff 네 번**: 깊은 서비스 체인에서 다섯 번째 팀까지 자동 연쇄 전달될 것이라 가정하면 안 된다.
- **consumer 100개**: 중앙 dependency 공간에 매우 많은 consumer를 직접 연결하는 구조는 한도에 부딪힐 수 있다.

그래프 검증 단계에서는 가능한 incident path를 열거하고 가장 긴 handoff chain을 계산하는 것이 좋다. 네 번을 넘는 경로는 상위 lead로 재라우팅하거나 사람이 새 조사를 시작하는 예외 절차가 필요하다. 이 글은 실제 constellation을 생성해 경로를 실행하지 않았으므로, 이 절차는 검증안이지 실행 결과로 제시하지 않는다.

이 토폴로지 검토에는 비용 경계도 들어가야 한다. 공식 문서에 따르면 constellation 조사 비용은 조사가 실제로 실행된 각 Agent Space의 investigation hours로 청구된다. 한 사건이 여러 Agent Space로 fan-out되면 단일 공간 안에 머무는 사건보다 총 investigation hours가 늘어날 수 있다.[2] 따라서 도입 체크리스트에 사건별 동시 참여 공간 수와 각 공간의 조사 지속 시간을 넣고, 정상·대규모 장애 각각에 fan-out 예산과 경보 임계값을 정해야 한다.

비용 모델은 `총 investigation hours = 각 참여 Agent Space의 investigation hours 합계`로 두고, handoff 횟수만 세지 말아야 한다. 예를 들어 세 공간이 동시에 오래 조사하면 라우팅 한 번으로 보여도 세 공간의 시간이 누적될 수 있다. 운영 대시보드에는 incident ID별 참여 공간 수, 공간별 시작·종료 시각, 누적 investigation hours, 예산 초과 시각을 함께 기록한다. 이는 권한·지연시간 결정과 비용 결정을 같은 topology review에서 다루기 위한 통제다.

## 프로덕션과 비프로덕션 연결은 기본 거부가 안전하다

공식 문서는 production과 non-production Agent Space 연결을 막으려면 production 공간을 관리하는 principal에 대해 constellation connection을 IAM에서 거부하는 방식을 제시한다.[2] 이는 네트워크가 사설이거나 계정이 같다는 사실만으로 환경 간 신뢰가 만들어지지 않는다는 점을 보여준다.

실무 기본값은 다음처럼 잡을 수 있다.

- production 공간은 승인된 production 공간과만 연결한다.
- 개발자 개인 또는 실험용 공간에서 production 공간으로 connection을 만들 권한을 거부한다.
- 관계 변경은 ticket과 만료일을 요구한다.
- 연결 후 양쪽 방향의 허용·거부 작업을 시험한다.
- asset에 비밀, 토큰, 전체 프로세스 인자 같은 민감 증거를 넣지 않는다.
- CloudTrail에서 cross-space 호출을 탐지하고 관계 원장과 대조한다.

특히 consumer/dependency 방향 테스트는 허용 테스트만으로 부족하다. Consumer가 dependency의 조사를 열고 읽을 수 있는지 확인하는 동시에, dependency가 consumer의 조사 상세를 읽지 못하는지 거부 테스트해야 한다. Lead/member에서는 양쪽이 넓은 작업을 갖는다는 점을 확인해야 한다.

## 연결 생성보다 종료 절차가 중요하다

Incident 중 임시로 관계를 추가했다면 종료 조건을 사전에 정의해야 한다. 장애가 끝난 뒤 연결을 유지할지, 언제 해지할지, 남은 조사와 asset에 누가 접근할지, 감사 증거는 어디에 보관할지를 결정한다. 연결 해지가 과거에 공유된 모든 데이터의 삭제를 뜻한다고 가정해서는 안 된다.

운영 runbook은 다음 상태를 명확히 나누는 편이 좋다.

- `PROPOSED`: 양쪽 소유자와 데이터 분류 검토 전
- `APPROVED`: 관계·방향·만료가 승인됨
- `CONNECTED`: 실제 연결을 읽어 확인함
- `ACTIVE_INCIDENT`: 특정 사건에서 cross-space 작업이 관찰됨
- `EXPIRED`: 신규 사용은 차단해야 하나 해지 검증 전
- `DISCONNECTED`: 양쪽에서 연결 부재를 확인함

이 상태명은 내부 운영 제안이며 AWS 공식 enum으로 제시하지 않는다. 연결 API 성공 응답만으로 `CONNECTED`를 선언하지 말고 양쪽 Agent Space에서 관계와 방향을 읽어 확인해야 한다. 해지 역시 한쪽 화면에서 보이지 않는 것만으로 끝내지 말고, 양쪽 호출이 실패 폐쇄적으로 차단되는지 확인한다.

편의성의 대가는 양쪽 소유자가 각각 connection을 만들고 Active 상태를 확인해야 한다는 점이다. 관계 유형도 제자리에서 바꿀 수 없고, 양쪽 연결을 제거한 뒤 새 관계로 다시 만들어야 한다. CloudFormation 생성이 지원되지 않으므로 console이나 AssociateService API를 기존 변경 관리에 넣어야 한다.[2] 팀 개편 때 관계를 바꾸는 작업은 단순 label 수정이 아니라 읽기 중단, 양쪽 해지 확인, 새 방향의 허용·거부 테스트를 포함한 migration이다. Rollback은 새 관계를 양쪽에서 제거하고 기존 관계를 다시 생성한 뒤 실제 호출 방향을 읽어 확인하는 절차로 준비해야 한다.

## 효과 측정은 “빨라졌다”보다 손실된 문맥을 계량한다

공식 발표는 반복 escalation과 handoff에서 context가 손실되는 문제를 줄이고 더 빠르게 root cause에 도달하도록 돕는다고 설명한다.[1] 그러나 Constellations 단독의 통제된 MTTR 개선 수치는 공개하지 않는다. 따라서 제품 문구를 보편적 성능 결과로 바꾸지 말아야 한다.

조직 내부에서 측정할 수 있는 지표는 더 구체적이다.

- 최초 cross-team engage까지 걸린 시간
- handoff마다 다시 요청된 정보의 수
- 상대 팀이 거부한 잘못된 라우팅 비율
- 권한 밖 asset 접근 시도와 정상 거부 비율
- 네 번 handoff 한계 때문에 수동 전환된 사건 수
- 사건별 참여 Agent Space 수와 누적 investigation hours
- fan-out 예산 또는 동시 참여 공간 임계값을 넘긴 사건 수
- incident 종료 후 만료된 연결이 남은 시간

이 지표는 속도와 통제를 함께 본다. MTTR만 줄이려다 whole-space 권한을 넓히는 선택을 막으려면, 데이터 노출과 잘못된 라우팅도 같은 대시보드에 있어야 한다.

AWS가 공개한 것은 handoff마다 latency와 오라우팅 가능성이 늘어난다는 설계 경고와 “더 빨리 root cause에 도달”한다는 제품 주장이지, Constellations 단독의 p50·p95 handoff 시간이나 MTTR 개선률은 아니다.[1][2] 그러므로 pilot의 성능 식은 `교차 팀 조사시간 = 최초 engage 대기 + 각 공간 조사시간의 critical path + 재질문·오라우팅 복구시간`으로 두고, 비용 식은 앞서 정의한 공간별 investigation hours 합계에 당시 적용 요율을 곱한다. 병렬 실행은 wall-clock을 줄일 수 있어도 합산 investigation hours를 늘릴 수 있으므로 두 결과를 함께 승인해야 한다. 전송·저장이나 로그 보존의 별도 가격이 공식 자료에 제시되지 않은 부분은 0으로 가정하지 말고 청구서상 증분 또는 `unknown`으로 남긴다.

## 채택 판단: 반복되는 두 팀 경로부터 연다

**pilot**은 같은 incident class가 반복되고 두 팀 사이의 소유권과 데이터 분류가 이미 정리된 경우에만 시작한다. 10건 이상의 비프로덕션 또는 저위험 incident에서 올바른 공간으로 라우팅된 비율이 90% 이상이고, 권한 밖 asset 거부 테스트가 모두 거부되며, 재질문 수와 최초 engage 시간이 기존 절차보다 줄고, 사건당 합산 investigation hours가 사전 예산 안일 때 그 pair를 채택한다. 네 번 handoff에 닿거나 fan-out 경보를 넘긴 사건은 성공률에서 제외하지 않고 수동 전환 실패로 기록한다.

**기다려야 하는 경우**는 incident별로만 공유해야 하는 민감 데이터가 whole-space 권한과 맞지 않을 때, GovCloud가 필요할 때, 상대 소유자의 상호 승인을 얻을 수 없을 때, 또는 fan-out 비용 상한을 만들지 못했을 때다. 채택 후 잘못된 공간이 민감 asset을 읽은 사건이 한 건이라도 생기거나 월 investigation-hour 예산을 연속 두 번 넘으면 connection을 양쪽에서 해지하고 기존 사람 중심 escalation으로 되돌린다. 이 기준은 AWS benchmark가 아니라 coarse-grained 권한을 허용하기 위한 내부 exit rule이다.

## Constellation 운영 계약: 방향·whole-space 권한·fan-out 예산

Constellations는 여러 Agent Space를 하나로 합치지 않는다. Lead/member와 consumer/dependency 관계를 이용해 어느 공간이 어느 공간의 조사·저널·자산을 읽고 메시지를 보낼 수 있는지 정하는 데 있다. 공간 자체의 지식과 권한은 각 공간에 남지만, connection permission은 incident 하나에 좁혀지지 않는 coarse-grained whole-space 경계다.

도입 전에는 관계 방향, 계정·조직·리전, 데이터 분류, pair당 단일 관계, lead 하나, consumer 100개, 네 번 handoff 한계를 그래프에 넣어야 한다. 여기에 각 Agent Space에서 실행된 조사 시간이 그 공간의 investigation hours로 청구된다는 점을 반영해, 여러 공간으로 fan-out될 때의 총 investigation hours 예산과 동시 참여·지속 시간 경보도 정해야 한다.[2] 그리고 연결 생성·사용·만료·해지를 CloudTrail과 내부 승인 원장으로 대조해야 한다. 그렇게 해야 Constellations가 필요한 팀에 사건을 전달하면서도 신뢰 경계와 비용 경계를 설명할 수 있는 incident-routing graph가 된다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-ops-agent-constellations/
[2] https://docs.aws.amazon.com/devopsagent/latest/userguide/configuring-integrations-and-knowledge-agent-space-constellations-index.html
[3] https://docs.aws.amazon.com/devopsagent/latest/userguide/about-aws-devops-agent-supported-regions.html

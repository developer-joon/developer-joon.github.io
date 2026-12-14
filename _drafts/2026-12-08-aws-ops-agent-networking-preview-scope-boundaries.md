---
title: "AWS Ops Agent for Networking 프리뷰: 자동 추론보다 먼저 확인할 네트워크 스코프 경계"
date: "2026-12-08 05:25:00 +09:00"
categories: ["클라우드"]
description: "읽기 전용 Networking 프리뷰의 리전·리소스·IPv6·하이브리드 경계를 먼저 확인하고 답변의 적용 범위를 검증한다."
featured_image: "https://picsum.photos/seed/aws-ops-agent-networking-preview-scope-boundaries/1600/900"
tags: [AWS, Ops Agent, 네트워크, Network Manager, 프리뷰, 장애 분석]
---

![낡은 고층 건물 사이의 창문과 비상계단이 빽빽하게 보인다](https://picsum.photos/seed/aws-ops-agent-networking-preview-scope-boundaries/1600/900)

AWS Ops Agent for Networking은 2026년 12월 2일 프리뷰로 공개된 AWS Ops Agent의 네트워킹 전문 기능이다. AWS는 여러 계정과 리전의 연결성 문제를 조사하고 네트워크 보안과 복원력을 개선하는 데 도움을 준다고 설명하며, 공개 프리뷰 기간에는 별도 요금이 없다고 밝혔다.[1] 그러나 이 제품을 “AWS 네트워크 전체를 이해하고 고치는 에이전트”로 받아들이면 시작부터 범위를 잘못 잡는다.

공식 문서가 정의하는 기능은 더 좁고 명확하다. 선택한 계정과 리전의 네트워크 리소스를 Network Manager의 network scope로 매핑하고, 연결성·라우팅·하이브리드 연결·네트워크 보안 문제를 조사한다. 무엇보다 **읽기 전용**이며 네트워크 구성을 변경하지 않는다.[2] 따라서 핵심 도입 과제는 어떤 리전과 리소스가 실제 분석 그래프 안에 들어왔는지 확인하고 답변이 미지원 영역을 넘어 일반화되지 않게 만드는 것이다.

이 글은 실제 프리뷰 환경에서 분석을 실행한 결과를 주장하지 않는다. 공식 문서의 지원 범위와 한도를 기준으로, 운영자가 답변을 신뢰하기 전에 확인할 스코프 계약을 정리한다.

## Network scope는 계정 목록보다 더 많은 것을 결정한다

Networking specialist를 Agent Space에 추가하면 AWS Network Manager에 network scope가 만들어진다. 이 스코프는 어떤 principal, 즉 계정·조직·OU를 포함하고 어떤 리전을 분석할지 정한다. Agent Space가 위치한 리전과 분석 대상 리전은 같을 필요가 없지만, 둘 다 프리뷰가 지원하는 집합 안에 있어야 한다.[3]

따라서 “조직을 연결했으니 모든 네트워크가 보인다”는 결론은 성립하지 않는다. 다음 세 집합의 교집합만 분석 대상이 된다.

- Agent Space가 Networking specialist를 제공하는 리전
- network scope에 선택한 분석 리전
- 선택한 principal 안에서 역할과 리전 활성화 상태가 정상인 계정

옵트인 리전을 계정이 활성화하지 않았다면 해당 principal은 부분 커버리지로 보고될 수 있다. 조직이나 OU를 추가할 때는 현재 멤버 계정으로 확장되며, 계정 수 한도를 넘으면 요청이 거부된다. 이미 연결된 조직이 이후 커져 한도를 넘으면 기존 계정은 유지되지만 초과 계정은 즉시 온보딩되지 않는다. 즉 조직 연결은 동적인 멤버십을 반영하지만 무제한 자동 확장을 제공하지 않는다.

운영 대시보드에는 단순한 ‘연결됨’ 표시보다 다음 값이 필요하다.

1. Agent Space 리전과 network scope 리전
2. 분석 대상으로 선택한 리전 목록
3. 기대 계정 수와 실제 포함 principal 수
4. 부분 커버리지 또는 역할 오류가 난 계정
5. 마지막 topology 갱신과 security finding 갱신 시각

이 다섯 값이 없으면 답변이 “문제가 없다”고 말해도 실제로는 문제 계정이나 리전이 스코프 밖일 수 있다.

## 서울 리전은 프리뷰 목록에 없다

공식 지원 리전 문서는 프리뷰 리전을 정확히 열 개로 제한한다. 버지니아 북부, 오하이오, 오리건, 아일랜드, 프랑크푸르트, 스톡홀름, 싱가포르, 시드니, 도쿄, 뭄바이다.[3] 서울 `ap-northeast-2`는 이 목록에 없다.

이 경계는 한국 운영팀에 두 가지 의미가 있다. 첫째, 서울에 만든 일반 AWS Ops Agent Agent Space가 다른 기능을 지원하더라도 Networking specialist가 나타난다고 가정할 수 없다. 둘째, 서울 워크로드를 다른 지원 리전의 Agent Space에서 분석 대상으로 선택할 수 있다고 추론해서도 안 된다. 문서는 선택 가능한 분석 리전 역시 같은 프리뷰 지원 집합이라고 명시한다.

따라서 서울 중심 아키텍처에서 이 프리뷰를 평가할 때는 현재 지원 리전 안에 있는 평가용 워크로드로 기능과 통제면을 검토하는 수준에 머물러야 한다. 지원 목록 밖 리전에 대한 보장이나 향후 일정은 공식 자료에 없으므로 운영 로드맵으로 확정하면 안 된다.

## 토폴로지 분석과 보안 분석의 리소스 집합은 다르다

지원 리소스 문서는 분석 종류를 두 묶음으로 나눈다.[4] 토폴로지·연결성 분석은 VPC, 서브넷, 라우팅 테이블, 보안 그룹, 네트워크 ACL, 인터넷·NAT 게이트웨이, ENI, VPC 피어링을 비롯해 PrivateLink, VPC Lattice, Transit Gateway, Cloud WAN, Network Load Balancer, EC2 인스턴스를 다룬다. Direct Connect와 Site-to-Site VPN도 포함되지만 AWS 경계까지만 분석한다. Network Firewall은 이 경로에서 stateless endpoint 범위로 명시된다.

네트워크 보안 분석은 다른 목록을 읽는다. VPC 계열 리소스와 EC2, Transit Gateway 외에 Application Load Balancer, Network Load Balancer, target group, listener, Network Firewall의 firewall·policy·rule group, WAF web ACL, API Gateway의 REST·HTTP API와 stage, CloudFront distribution이 포함된다.

이 차이 때문에 다음 질문은 별도로 다뤄야 한다.

- “A에서 B로 패킷 경로가 연결되는가?”는 토폴로지·연결성 질문이다.
- “이 구성에 과도한 노출이나 보안상 문제가 있는가?”는 보안 finding 질문이다.
- 특정 리소스가 보안 분석 목록에 있다고 해서 동일 리소스의 모든 연결 경로가 토폴로지 분석에서 모델링됨을 의미하지 않는다.
- 반대로 토폴로지에 보이는 리소스가 모든 보안 규칙과 관리형 정책 검사를 제공한다는 의미도 아니다.

예를 들어 Application Load Balancer는 보안 분석 목록에는 있지만 토폴로지·연결성 목록에서 명시된 로드 밸런서는 Network Load Balancer다. 답변이 ALB의 보안 finding을 근거로 end-to-end 경로까지 검증했다고 말한다면 분석 종류를 혼동한 것이다.

## 미지원 네트워크를 명시적으로 음영 처리하라

프리뷰 한도 문서는 IPv6를 지원하지 않는다고 명시한다.[5] 이는 IPv6 전용 경로와 IPv4·IPv6를 함께 쓰는 dual-stack 서비스에서 “전체 연결성 검증”이라는 표현을 사용할 수 없다는 뜻이다. IPv4 경로가 정상이어도 IPv6 라우팅, 보안 그룹, NACL, DNS 결과의 차이는 별도로 확인해야 한다.

AWS Client VPN도 지원 리소스 목록에 없다. Direct Connect와 Site-to-Site VPN은 포함되지만 분석이 AWS 쪽 경계에서 끝난다.[4] 따라서 온프레미스 라우터, 통신사 구간, 고객 게이트웨이 뒤의 내부 네트워크, 실제 사용자 단말까지 이어지는 경로를 검증했다고 말할 수 없다. 하이브리드 장애에서 에이전트가 AWS 측 구성이 정상이라고 답해도 반대편 BGP 정책이나 방화벽, 물리 회선 상태는 별도 증거가 필요하다.

미지원 범위를 운영 UI나 인시던트 템플릿에 다음처럼 남기는 것이 좋다.

| 경로 요소 | 프리뷰 해석 |
| --- | --- |
| IPv4 VPC·TGW·Cloud WAN | 문서화된 지원 범위 안에서 분석 후보 |
| IPv6 또는 dual-stack | IPv6 경로는 미지원, 별도 도구 필요 |
| Direct Connect·Site-to-Site VPN | AWS edge까지만 분석 |
| Client VPN | 지원 목록 밖, 답변의 커버리지로 계산하지 않음 |
| ALB·WAF·CloudFront | 보안 finding 범위와 연결성 범위를 분리 |
| 제3자 가상 어플라이언스 | 명시적 지원 여부를 별도로 확인 |

여기서 ‘지원 목록 밖’은 반드시 장애 원인이 있음을 의미하지 않는다. 에이전트의 부정적 판단이 해당 구간에 대한 증거가 될 수 없다는 의미다.

## 읽기 전용은 안전 경계이자 운영 한계다

공식 문서는 Networking specialist가 리소스를 읽고 분석할 뿐 네트워크 구성을 변경하지 않는다고 반복해서 명시한다.[2][5] 따라서 에이전트가 보안 그룹 규칙, 라우팅 테이블, 방화벽 정책을 자동 수정한다고 설명하면 잘못이다. 수정 제안은 운영자가 검토해 별도 변경 절차로 적용해야 한다.

읽기 전용 모델은 프리뷰 평가에서 장점이 있다. 다수 계정의 네트워크를 연결하더라도 의도하지 않은 변경 위험을 줄인다. 반면 “탐지에서 복구까지 한 번에”라는 기대는 충족하지 않는다. 운영팀은 최소한 다음 인계 계약을 별도로 가져야 한다.

1. 답변에서 문제 리소스와 근거 finding을 식별한다.
2. 사람이 실제 리소스 설정과 관련 로그를 대조한다.
3. 변경 요청에 대상, 예상 영향, 롤백, 승인자를 기록한다.
4. 별도 자동화나 콘솔·IaC로 수정한다.
5. 수정 뒤 동일 경로와 보안 검사를 다시 수행한다.

이 절차에서 1번의 자연어 답변을 곧바로 3번의 변경 명세로 취급하면 안 된다. 답변은 분석 스코프와 수집 시각에 종속되며, 실제 변경 시점에는 토폴로지가 달라졌을 수 있다.

## 24시간 finding 주기를 실시간 상태와 혼동하지 않는다

보안 분석은 스캔당 최대 30만 리소스, 리소스당 최대 200개 연결을 처리하며 finding은 24시간마다 갱신된다. 새 계정을 network scope에 추가하면 초기 finding은 약 60분 안에 나타나지만, 같은 계정을 다른 스코프에서 재사용하면 최대 24시간이 걸릴 수 있다. 단일 finding 크기도 400KB로 제한된다.[5]

이 값들은 서비스 경계를 나타내며 성능 벤치마크로 사용할 수 없다. “약 60분”을 모든 조사 결과가 한 시간 안에 나온다는 SLA로 바꾸면 안 되고, “24시간 갱신”을 실시간 탐지로 표현해서도 안 된다. 지금 막 변경한 보안 그룹이나 방화벽 정책을 질문했을 때 topology read와 security finding이 서로 다른 시점의 상태를 반영할 수 있다.

답변을 증거로 보존하려면 최소한 다음 시각을 함께 기록해야 한다.

- 질문을 보낸 시각
- network scope 구성이 마지막으로 바뀐 시각
- 해당 계정이 스코프에 들어온 시각
- topology 또는 리소스 수집 시각
- security finding 갱신 시각
- 사람이 실제 구성 값을 읽어 대조한 시각

같은 인시던트에서도 실시간에 가까운 구성 조회와 최대 하루 전 finding을 하나의 ‘현재 상태’로 합치지 않아야 한다.

## 계정과 리소스 한도는 커버리지 품질을 바꾼다

한 Networking specialist 연결에는 network scope 하나만 허용되고, 한 스코프에는 principal 최대 3,000개가 들어간다. 조직 모드의 Agent Space도 멤버 계정 최대 3,000개이며, 한 조직 연결에 직접 적을 수 있는 account ID는 1,000개다. 이 값들은 조정할 수 없다.[5]

대규모 조직에서는 단순히 한도 아래인지 확인하는 것만으로 부족하다. 조직이 3,000개에 가까워질 때 신규 계정이 자동 온보딩되지 않는 상태를 모니터링해야 한다. 삭제되거나 assume할 수 없는 보조 계정 역할은 제거 감지까지 최대 6시간 걸릴 수 있으므로, 접근을 즉시 끊어야 한다면 Agent Space에서 계정을 직접 제거해야 한다.

보안 스캔의 30만 리소스와 리소스당 200 연결 한도도 커버리지 해석에 영향을 준다. 대형 허브 VPC나 연결이 매우 많은 보안 경계에서는 일부 관계가 분석 상한에 닿을 수 있다. “오류가 발견되지 않았다”보다 “스캔 대상과 연결 수가 한도 안에서 완전했는가”를 우선 확인해야 한다.

## 프리뷰 평가용 스코프 검증안

이 글에서는 실제 Agent Space를 생성하거나 네트워크 질문을 실행하지 않았다. 프리뷰 도입 전에는 작고 의도적으로 불완전한 평가 스코프를 만들어 다음 경계를 확인하는 편이 안전하다.

**리전 경계**에서는 지원 리전 두 곳의 VPC를 포함하고, 지원하지 않는 리전은 성공 사례에 섞지 않는다. Agent Space 리전과 분석 대상 리전이 달라도 작동하는 문서상 계약을 확인하되, 서울 지원으로 확대 해석하지 않는다.

**리소스 경계**에서는 VPC 피어링, Transit Gateway, PrivateLink, NLB를 포함한 IPv4 경로를 만들고 각 구성의 실제 route와 security control을 사람이 대조한다. 별도로 IPv6, Client VPN, 온프레미스 측 라우터를 미지원 표본으로 두어 답변이 이를 커버한 것처럼 말하지 않는지 확인한다.

**분석 종류 경계**에서는 같은 리소스에 대해 연결성 질문과 보안 질문을 독립적으로 실행한다. topology 증거와 security finding의 수집 시각, 지원 리소스 목록이 다름을 결과 기록에 남긴다.

**갱신 경계**에서는 계정을 새로 추가한 직후, 약 60분 뒤, 24시간 뒤의 finding 상태를 구분한다. 문서상 예상 시간과 실제 관측을 섞지 않고, 평가 환경에서 얻은 시간도 일반 SLA로 발표하지 않는다.

**읽기 전용 경계**에서는 수정 제안이 나와도 에이전트가 리소스를 변경하지 않았음을 CloudTrail과 리소스 구성으로 확인한다. 수정은 별도 승인된 변경으로 수행하고 재검증한다.

평가 결과의 합격 기준은 답변 문장 자체의 그럴듯함보다 스코프 정확성에 둬야 한다. 기대 계정·리전·리소스 집합과 실제 network scope가 일치하고, 미지원 경로를 명시하며, 오래된 finding을 현재 상태로 오인하지 않고, 변경 권한이 없다는 점이 유지되어야 한다.

## 조사 시간, 온보딩 노동, 프리뷰 비용을 함께 판정한다

AWS는 “분 단위의 검증된 답변”을 말하지만 질문 유형, 토폴로지 크기, 정답 판정법을 공개하지 않는다. 이 글에서 확인 가능한 운영 시간은 새 계정 finding이 약 60분 안에 나타나고 정기 finding은 24시간 주기로 갱신된다는 문서값뿐이며, 둘 다 질의 응답 latency나 진단 정확도 SLA가 아니다.[1][5] 평가에서는 동일 장애 표본에 대해 사람이 route table·security group·flow evidence를 모으는 시간과 specialist가 근거를 제시한 시간을 재되, unsupported path와 오래된 finding을 제외한 뒤 `정확한 가설까지 걸린 시간`을 비교해야 한다.

편의성의 대가는 scope 운영이다. Network Manager scope, 계정·OU role, opt-in Region 활성화, topology와 security resource inventory, 24시간 freshness 표기, unsupported IPv6·Client VPN·customer edge 표를 유지해야 한다. remediation은 별도 change ticket·IaC·승인·재검증으로 이어진다. 철회 시 specialist 연결과 scope를 제거하고, 서비스가 만들었던 역할과 권한을 정리하며, 기존 Network Manager·Reachability Analyzer·로그 기반 runbook으로 복귀해야 한다. 이 rollback 노동을 측정하지 않으면 read-only라는 사실만으로 lock-in이 낮다고 판단하기 어렵다.

공개 프리뷰 동안 specialist 기능의 추가 요금은 없지만 총 평가비가 0은 아니다.[1] 공식 Sources는 GA 가격이나 별도 meter를 제시하지 않는다. 예산식은 다음처럼 두는 편이 안전하다.

`월 평가비 = 0(프리뷰 기능료) + Network Manager/CloudWatch/CloudTrail 등 실제 사용료 + 리전 간 조회·데이터 처리비 + 평가용 리소스 + (scope 운영시간 + 수동 remediation시간) × 인건비율`

인접 서비스의 실제 bill과 GA 전환 후 가격은 각각 실측값과 `unknown`으로 분리한다. 여러 scope에서 계정을 다시 쓰며 최대 24시간을 기다리는 반복, stale finding 때문에 수행하는 재확인, 지원 밖 경로를 별도 도구로 조사하는 노동도 빠뜨리면 안 된다.

**제한 도입**은 지원 열 개 리전 안의 IPv4 AWS-native estate에서 기대 principal·리소스의 100%가 scope에 들어오고, 알려진 장애 표본의 근거 일치율과 조사 시간이 사전 기준을 통과하며, read-only handoff의 변경·rollback 시간이 허용치 안일 때다. **pilot 유지**는 coverage는 맞지만 정확도나 운영 절감이 아직 표본 부족일 때다. **대기**는 서울·IPv6·Client VPN·customer edge가 핵심 경로이거나, 24시간 security freshness가 incident SLO에 맞지 않거나, GA 가격 미확정 때문에 총비용 승인을 받을 수 없을 때다.

## Networking 프리뷰 수용 조건: scope coverage를 증명한다

AWS Ops Agent for Networking 프리뷰는 여러 계정의 AWS 네트워크를 하나의 분석 맥락으로 묶는 흥미로운 읽기 전용 도구다. 하지만 그 맥락은 AWS 네트워크 전체를 포괄하지 않는다. 지원되는 열 개 리전, 선택된 principal, 서로 다른 topology·security 리소스 목록, IPv4 중심의 경로, AWS edge까지의 하이브리드 범위, 24시간 finding 주기, 명시된 계정·리소스 한도로 외곽선이 그어진다.

따라서 운영자가 신뢰해야 할 첫 번째 산출물은 커버리지 명세다. 어떤 리전과 계정, 리소스, IP 계열, 수집 시점이 답변에 들어갔는지 증명할 수 있어야 한다. 그 외곽선이 명확할 때만 Networking specialist의 답변을 조사 가설로 사용할 수 있다. 읽기 전용 프리뷰를 자동 복구기로 포장하지 않고, 미지원 네트워크를 음영 처리하는 것이 올바른 출발점이다.

## Sources
[1] https://aws.amazon.com/about-aws/whats-new/2026/12/announcing-aws-ops-agent-for-networking-preview/
[2] https://docs.aws.amazon.com/network-manager/latest/ops-agent-networking/ops-agent-networking-what-is.html
[3] https://docs.aws.amazon.com/network-manager/latest/ops-agent-networking/ops-agent-networking-supported-regions.md
[4] https://docs.aws.amazon.com/network-manager/latest/ops-agent-networking/ops-agent-networking-supported-resources.html
[5] https://docs.aws.amazon.com/network-manager/latest/ops-agent-networking/ops-agent-networking-quotas.html

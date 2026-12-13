---
title: "GuardDuty 경보 뒤 무엇을 자동 격리할까: AWS Continuum for threats의 learn·enforce 경계"
date: 2026-12-08 07:00:00 +09:00
categories: ["보안"]
description: "AWS Continuum for threats 게이티드 프리뷰를 learn·enforce 상태 전이와 IAM 자격 증명·EC2 격리의 권한, 승인, 오탐, 롤백 경계로 검토한다."
featured_image: "https://picsum.photos/seed/aws-continuum-threats-learn-enforce-containment-boundary/1600/900"
tags: ["AWS Continuum", "Amazon GuardDuty", "Incident Response", "Containment", "IAM", "EC2"]
---

![해가 비치는 지붕 덮인 철도 승강장과 선로가 길게 이어진다](https://picsum.photos/seed/aws-continuum-threats-learn-enforce-containment-boundary/1600/900)

AWS Continuum for threats는 GuardDuty finding을 대시보드에 조사·승인·containment 흐름을 더한 서비스다. Amazon GuardDuty, AWS CloudTrail, AWS Config, 고객 enrichment를 인프라·비즈니스 맥락과 상관 분석하고, 조사 보고서와 권장 대응을 만들며, 승인된 일부 containment를 수행하는 gated preview다.[1] 현재 직접 대응으로 명시된 범위는 손상된 IAM 자격 증명 격리와 손상된 EC2 인스턴스 격리다. 여기서 운영의 핵심 질문은 “AI가 위협을 찾는가”보다 “어떤 대응 유형을 누가 learn에서 enforce로 승격하며, 그 권한이 어디까지인가”다.

AWS 설명에 따르면 각 response type은 사람이 모든 동작을 승인하는 learn mode에서 시작한다. 팀이 신뢰를 쌓으면 개별 response type을 enforce mode로 옮길 수 있다.[1] 자동화 스위치의 단위도 계정 전체가 아니라 response type이다. IAM containment를 자동화해도 EC2 isolation은 계속 승인형으로 둘 수 있어야 하고, 같은 유형 안에서도 대상 계정·환경·자산 중요도에 따른 별도 권한 경계가 필요하다.

## 탐지·조사·승인·격리를 한 단계로 합치지 않는다

Continuum의 흐름은 최소 네 단계로 나눠야 한다. 첫째, GuardDuty와 관련 신호에서 후보 위협을 수집한다. 둘째, CloudTrail·Config·고객 enrichment와 AWS 환경 맥락을 연결해 사건 설명과 권고를 만든다. 셋째, response type의 mode와 정책에 따라 사람 승인을 요구하거나 사전 승인된 동작을 선택한다. 넷째, 실제 IAM 또는 EC2 제어면에서 containment를 실행하고 결과를 검증한다.

각 단계의 실패 의미가 다르다. finding이 누락된 것은 탐지 공백이다. 잘못된 account·resource·business owner가 연결된 것은 맥락 오류다. 올바른 조사에 과도한 격리를 선택한 것은 정책 오류다. 적절한 격리 요청이 권한 부족으로 적용되지 않은 것은 집행 실패다. 하나의 “incident handled” 상태로 합치면 오탐과 미집행을 구분할 수 없다.

운영 원장에는 `finding_id`, 원본 신호, 대상 account·region·resource, 조사 근거, 추천 action type, 당시 mode, 승인자 또는 사전 승인 policy, 요청 시각, 실제 API 결과, 사후 검증, 해제 시각을 각각의 필드에 남긴다. 모델이 만든 요약은 원본 신호와 API 결과를 대체하지 않는다.

## learn mode는 관찰 모드가 아니라 승인형 집행 모드다

learn이라는 이름을 “아무것도 하지 않는 dry run”으로 해석하면 안 된다. 발표문은 learn mode에서 팀이 각 action을 승인한다고 설명한다.[1] 즉 승인되면 실제 containment가 일어날 수 있다. 도입 초기에는 승인 UI에 대상, 이유, 예상 효과, 영향 범위, 만료 또는 롤백 계획이 보여야 한다.

learn 기간은 단순히 일정 기간을 채우는 방식보다 증거 조건으로 운영한다. response type별로 권고 건수, 승인·거부·수정 비율, 잘못 연결된 자산 비율, 실제 집행 성공률, 서비스 영향, 평균 해제 시간, 재발률을 집계한다. “100건 중 95건 승인” 같은 비율만으로 승격하지 않는다. 나머지 5건이 결제·인증 같은 중요 경로였다면 위험이 훨씬 크다.

거부 사유도 분류해야 한다. 위협이 아니어서 거부했는지, 대상은 맞지만 업무 시간이라 보류했는지, containment 방법이 과도했는지, 증거가 부족했는지 구분한다. 모델 개선 문제와 권한 설계 문제를 같은 큐에 넣지 않는다. 승인자가 action을 수정했다면 원래 권고와 실제 집행을 모두 보존한다.

## enforce 승격은 response type별 권한 변경이다

enforce mode로 옮기는 것은 UI 설정 변경이 아니라 자동화 principal에 production write 권한을 위임하는 보안 변경이다. 변경 요청에는 대상 response type, 허용 account·OU·region, resource tag, 제외 자산, 최대 동시 격리 수, 시간대, 만료, emergency stop, 승인 근거를 명시한다. 승격과 권한 확대를 같은 변경으로 묶지 않는다.

탐지 읽기와 containment 쓰기에 서로 다른 역할을 부여한다. Continuum의 read path는 환경 맥락 수집을 담당하고, IAM session 종료나 EC2 network 변경 권한은 action별 전용 실행 역할에만 부여한다. 서비스가 사용할 수 있는 API·resource·condition도 최소화한다. 가능하면 production, staging, shared service, security tooling 계정을 서로 다른 policy와 mode로 운영한다.

자동 격리에는 rate limit과 circuit breaker가 필요하다. 동일한 잘못된 규칙이나 상관 분석 오류가 많은 자산을 동시에 격리하지 못하도록 account별·application별 동시 실행 수를 제한한다. 일정 시간 안에 실패율이나 수동 해제율이 임계치를 넘으면 해당 response type을 learn으로 되돌린다. 이 전환 자체도 감사 이벤트여야 한다.

## IAM 자격 증명 격리는 identity 전체 삭제와 다르다

“손상된 IAM 자격 증명 격리”가 정확히 어떤 session·key·principal을 대상으로 어떤 효과를 내는지는 preview 계정의 실제 action detail과 CloudTrail에서 확인해야 한다. 발표문은 가능한 containment 유형을 말하지만 모든 credential 유형에 대한 동일한 revocation 의미를 공개적으로 세분화하지 않는다.[1] 따라서 운영자는 access key 비활성화, role session 차단, policy deny, 사용자 격리 같은 서로 다른 효과를 한 단어로 뭉뚱그리지 않아야 한다.

IAM action 승인 화면에는 principal ARN, credential 또는 session 식별자, 최초·마지막 관찰, 호출 source, 영향받는 workload, 대체 인증 경로를 표시한다. shared role을 여러 workload가 쓴다면 한 workload 침해 때문에 전체 서비스가 멈출 수 있다. R26과 같은 workload identity가 있다면 subject 단위 attribution을 활용하되, 실제 containment API가 그 subject만 차단할 수 있는지는 별도로 확인한다.

격리 뒤 검증은 “API 성공”에서 실제 차단 효과 확인으로 이어진다. 의심 session의 후속 AWS 호출이 거부되는지, 새 session 발급 경로가 남아 있지 않은지, access key 복제본이나 외부 broker가 재발급하지 않는지 확인한다. 동시에 정상 workload용 대체 role과 break-glass 경로가 작동하는지 본다. 복구 시에는 원래 credential을 그대로 되살리기보다 새 credential과 좁은 policy를 발급하고 원인을 제거한다.

## EC2 격리 전 네트워크 영향 지도를 작성한다

EC2 isolation도 인스턴스를 “끄는 것”과 동일하다고 가정해서는 안 된다. 실제 preview action이 security group, network interface, session, instance 상태 중 무엇을 변경하는지 계정에서 확인하고, 변경 전후 state를 증거로 남겨야 한다. 중요한 것은 격리 대상 하나가 아니라 그 인스턴스에 연결된 load balancer, autoscaling, database, service discovery, management channel의 영향이다.

격리 전에는 자산 owner, business criticality, redundancy, health check, 데이터 유실 가능성, 관리 접속 경로를 확인한다. 격리 뒤에는 외부 egress와 lateral movement 경로가 닫혔는지, 공격자 session이 끊겼는지, forensic snapshot과 로그 수집 경로는 남았는지 검증한다. 완전한 네트워크 차단이 조사 데이터 수집까지 막으면 목적을 해친다.

autoscaling group이 격리된 인스턴스를 자동 교체할 때 같은 취약 구성의 새 인스턴스가 생길 수 있다. launch template, image, bootstrap secret, instance role을 함께 확인해야 한다. EC2 한 대의 containment가 root cause 제거로 오인되지 않도록 사건 상태를 `contained`, `eradicated`, `recovered`로 각각 기록한다.

## 오탐 비용과 미탐 비용을 response type별로 계산한다

Continuum for threats 출시 공지는 탐지율, 오탐률, 조사시간 단축 수치를 공개하지 않는다. AWS News Blog에 나온 하루 400조 network flow와 분당 2,000억 event는 AWS 전체 threat intelligence 규모에 대한 공급자 보고치이며 이 기능의 정확도를 뜻하지 않는다.[2] 따라서 enforce 승격 기준은 고객 환경에서 수집한 검토 결과여야 한다.

IAM containment의 오탐은 인증 장애와 배포 중단으로 이어질 수 있다. EC2 isolation의 오탐은 서비스 가용성과 증거 보존에 영향을 준다. 반대로 미탐은 공격자의 체류와 횡적 이동을 늘린다. 동일 severity라도 자산과 action의 비용이 다르므로 response type·자산 등급별 임계값을 둔다.

평가 샘플에는 정상적인 대량 배포, incident drill, unusual admin maintenance, red-team activity, 취약 credential 사용, 실제 악성 행위를 포함한다. 그러나 공격 절차를 재현하는 데 초점을 두기보다 어떤 신호가 만들어지고 어떤 승인·격리·해제 증거가 남는지를 검증한다. 테스트 계정과 production에는 별도 권한을 적용한다.

## 데이터와 콘솔 경계도 preview 조건에 포함한다

Continuum for threats는 일반 공개 preview나 GA가 아니라 접근 신청이 필요한 gated preview이며 현재 발표된 리전은 버지니아 북부, 오리건, 프랑크푸르트다.[1] 조직 전체 rollout을 가정하지 말고 데이터 처리 리전, source account 연결, cross-region 로그, 고객 enrichment의 민감도를 사전에 검토한다.

콘솔뿐 아니라 Claude Code와 ChatGPT Codex 통합 사용도 발표됐다.[1] 이 통합이 investigation을 어디까지 읽고 어떤 action을 요청할 수 있는지 별도 권한으로 취급해야 한다. 개발자 도구에서 사건을 조회하는 편의가 containment 실행 권한까지 암묵적으로 확대해서는 안 된다. tool integration은 read-only investigation, action proposal, action approval, mode 변경을 서로 다른 capability로 나눈다.

고객 enrichment에는 자산 owner, 업무 중요도, maintenance window, 데이터 분류 같은 유용한 정보가 들어갈 수 있다. 정확하지 않거나 오래된 enrichment는 prioritization과 containment를 잘못 유도한다. source, 갱신 시각, owner, confidence를 기록하고, 값이 없을 때 안전한 기본값을 정한다.

## 롤백은 원상복구가 아니라 안전한 재진입이다

격리 해제는 단순히 안전한 재진입 조건을 충족한 뒤 policy와 network state를 복구하는 절차다. 침해 원인이 남은 상태로 원상복구하면 공격자를 다시 연결한다. 해제 조건은 credential rotation, 악성 persistence 제거, image 또는 dependency 수정, detection 재검사, owner 승인, 모니터링 강화가 될 수 있다.

각 action에는 실행 전 snapshot, 되돌릴 변경 목록, 최대 격리 시간, 자동 만료 여부, 수동 owner를 둔다. 자동 해제가 위험하면 expiry는 “해제”가 아니라 “재승인 필요”를 의미하게 한다. 반대로 영구 격리가 방치되지 않도록 SLA를 둔다. 격리와 해제 모두 API 결과와 효과 검증을 남긴다.

권장 복구 연습은 세 가지다. 첫째, 정당한 IAM session이 잘못 격리됐을 때 최소 권한의 새 session으로 업무를 복구한다. 둘째, EC2 격리 후 forensic path를 유지하면서 traffic을 건강한 instance로 전환한다. 셋째, Continuum control plane이나 권한 경로가 실패했을 때 사람이 기존 IAM·EC2 도구로 containment와 해제를 수행한다.

## learn 큐를 운영비와 승격 증거로 바꾼다

공개 자료에는 이 기능의 조사시간 단축, 탐지율, 오탐률, 격리 완료시간도 가격도 없다. 그러므로 성능 가설은 “GuardDuty finding 하나당 analyst 조사·승인 시간과 containment까지의 시간이 줄어드는가”로 측정한다. response type별로 기존 수동 흐름과 learn 흐름의 `finding 접수→근거 확인→승인→API 실행→효과 확인` 시간을 재고, p50·p95, 야간 호출 수, 잘못 연결된 자산, 수동 수정·해제 시간을 함께 본다. 승인 클릭만 빨라지고 사후 복구가 길어지면 운영 개선이 아니다.

도입에는 GuardDuty·CloudTrail·Config 신호, 최신 고객 enrichment, Continuum read path, IAM/EC2 action별 실행 role, 승인자와 emergency stop이 필요하다. 기존 SOAR를 한 번에 제거하지 말고 동일 finding을 read-only로 비교한 뒤 IAM containment 한 유형만 learn으로 연결한다. rollback은 enforce를 learn으로 내리는 것, 자동화 role의 write 권한을 회수하는 것, 기존 incident runbook으로 돌아가는 것을 모두 포함한다. 이미 격리된 credential과 instance는 mode 강등으로 복구되지 않으므로 action별 안전한 재진입 절차가 별도로 남아야 한다.

고정 서비스 가격이 공개되지 않은 상태의 월 추정은 다음처럼 재현한다.

`월 추정액 = Continuum 계약/사용료(견적) + GuardDuty·CloudTrail·Config 기존 및 증가분 + enrichment 저장·전송량 × 해당 요율 + 격리 중 대체 EC2·복구 자원 비용 + (analyst 검토·승인·오탐 복구 시간 × 내부 시간단가)`

절감 후보는 수동 조사 시간이고, 비용 증폭 요인은 중복 SOAR 운영, cross-region log, 장기 증거 보존, 오탐으로 생긴 인증 장애와 대체 capacity다. gated preview에서 확인한 계약과 가격을 GA 예산으로 고정하지 않는다.

결정은 **기존 GuardDuty 운영팀이 있는 조직의 제한 파일럿**이다. 원본 finding과 조사 근거를 연결하고, read role과 action role을 분리하며, IAM과 EC2의 실제 API 효과·blast radius를 계정에서 확인한다. production·staging의 mode를 분리하고 동시 격리 제한, circuit breaker, 감사 가능한 강등을 둔다. 한 response type에서 승인·거부·수정·집행 실패·수동 해제 분포가 대표적인 incident drill을 포함하고, 오탐 복구 p95와 containment p95가 사전 기준을 모두 충족할 때만 enforce로 승격한다. 접근 승인이 없거나 action 의미·가격·데이터 리전을 확정하지 못한 조직은 기다린다. 탐지 confidence는 계속 production write 권한과 독립된 입력이다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-continuum-for-threats-gated-preview/
[2] https://aws.amazon.com/blogs/aws/aws-is-making-a-higher-standard-of-security-possible

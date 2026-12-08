---
title: "~/.aws 평문 키를 없애면 에이전트도 안전할까: AWS Credential Daemon의 로컬 신뢰 경계"
date: 2026-12-08 07:10:00 +09:00
categories: ["보안"]
description: "AWS Credential Daemon 프리뷰의 로컬 소켓·credential_process·macOS keychain·Linux TPM과 file backend를 구분하고 same-UID 에이전트, scope-down, 감사의 남는 신뢰 경계를 검토한다."
featured_image: "https://picsum.photos/seed/aws-credential-daemon-local-agent-credential-trust-boundary/1600/900"
tags: ["AWS Credential Daemon", "AWS CLI", "TPM", "Keychain", "Credential Process", "AI Agent"]
---

![전구 줄이 켜진 밤 골목 양쪽으로 상점이 이어진다](https://picsum.photos/seed/aws-credential-daemon-local-agent-credential-trust-boundary/1600/900)

AWS Credential Daemon, 즉 `credsd`는 개발자 workstation에서 장기 AWS credential과 third-party secret을 평문 파일 대신 보호된 backend에 봉인하고, CLI·SDK·로컬 agent에 짧은 수명 credential을 local socket으로 제공하는 open-source preview다. AWS CLI preview 통합과 signed macOS·Linux package가 제공되며 Apache-2.0으로 공개됐다.[1] 이 변화는 `~/.aws/credentials`를 읽어 장기 key를 복사하는 공격면을 줄인다. 하지만 같은 OS user로 실행되는 비격리 agent가 가진 cloud 권한까지 자동으로 줄이지는 않는다.

안전성은 네 층으로 나눠 봐야 한다. 첫째 장기 secret을 어디에 암호화해 보관하는가. 둘째 어떤 local process가 daemon socket에 credential을 요청할 수 있는가. 셋째 daemon이 어떤 짧은 session을 어떤 permission ceiling으로 발급하는가. 넷째 실제 AWS·third-party 요청을 agent process가 직접 서명하는가, sandbox egress가 대신 서명하는가다. “hardware-backed”라는 한 단어로 네 층을 덮으면 same-UID와 file backend, CloudTrail attribution 공백이 남는다.

## 로컬 daemon이 바꾸는 것과 바꾸지 않는 것

기존 AWS CLI·SDK는 static access key, SSO token, session cache를 `~/.aws/` 아래 파일에 둘 수 있었다. OS file permission은 다른 user를 막을 수 있지만 개발자와 같은 uid로 실행되는 coding agent를 구분하지 못한다. agent가 평문 파일을 읽거나 복사하면 credential의 수명 동안 다른 환경에서 replay할 수 있다.[2]

credsd는 장기 material을 master key 아래 봉인하고 short-lived credential을 memory에서 제공한다. CLI와 SDK는 `credential_process` profile로 연결할 수 있다. 요청 때 daemon은 kernel이 보고한 uid, pid, executable path를 local audit log에 기록한다.[2] 장기 key가 agent 환경이나 dotfile에 나타나지 않는다는 것은 분명한 개선이다.

그러나 비격리 agent가 개발자와 같은 uid로 실행되고 `credential_process`나 AWS CLI를 호출할 수 있다면 daemon에 short-lived credential을 요청할 수 있다. long-lived key를 훔치지 못해도 현재 session 권한으로 의도하지 않은 API를 호출할 수 있다. AWS도 이 경계를 명시하며 agent용 dedicated role, inline scope-down, sandbox를 별도 통제로 권고한다.[2]

## hardware-backed는 설치 형태에 따라 다르다

공식 설치 문서의 backend 표는 macOS signed release가 data protection keychain, Linux TPM build가 TPM 2.0, TPM 없는 Linux가 file backend를 사용한다고 설명한다.[3] macOS official package는 Apple silicon과 macOS 11 이상을 대상으로 하며 Intel Mac은 지원하지 않는다. Linux는 x86_64와 arm64 package가 있고 TPM build에는 TPM 2.0과 관련 library가 필요하다.

file backend는 encryption key를 daemon account가 읽는 disk file에 두는 software-protected 방식이다. 해당 파일을 읽는 주체는 credential을 복호화할 수 있어 AWS 문서도 명시적으로 위험을 수용할 때만 사용하라고 경고한다.[3] full-disk encryption은 powered-off disk theft에는 도움이 되지만 host가 실행 중이고 root 또는 daemon file access가 탈취된 상황을 같은 방식으로 막지 못한다.

설치 표준은 backend를 자동 탐지 결과로 방치하지 말고 allowlist로 강제한다. Linux production workstation은 `tpm`만 허용하고, file backend 예외에는 owner, 이유, disk encryption, expiry, 보완 통제를 기록한다. `credsd status`의 backend와 data directory, socket을 inventory에 수집하고 예상과 다르면 credential migration을 중단한다.

| 환경 | 공식 backend | 보호하는 것 | 남는 경계 |
|---|---|---|---|
| macOS signed package | data-protection-keychain | signed app이 여는 master key | same-user 요청, host compromise |
| Linux TPM package | TPM 2.0 | device-bound master key | root·runtime compromise, socket authorization |
| Linux file backend | mode 제한 disk file | 평문 key 직접 노출 감소 | hardware binding 없음, file 복사 위험 |
| agent sandbox + egress | daemon과 egress signing | agent 환경에서 실물 credential 제거 | route·policy가 허용한 API 오용 |

GitHub repository는 pre-release preview로 commands, configuration, socket API, on-disk format이 release 사이에 migration 없이 바뀔 수 있다고 경고한다.[4] package update를 일반 patch처럼 자동 배포하지 말고 sealed credential backup·recovery, rollback compatibility, profile resolution을 staging host에서 확인한다.

## credential_process가 제공하는 호환성과 남기는 노출면

`credential_process`는 기존 CLI와 SDK가 external process에서 JSON credential을 받아 쓰는 표준 연결점이다. 공식 문서는 어떤 CLI·SDK version에서도 이 profile을 사용할 수 있다고 설명한다.[3] application code를 크게 바꾸지 않고 평문 key를 없앨 수 있다는 것이 장점이다.

하지만 이 경로에서는 consumer process가 short-lived access key, secret key, session token을 실제로 받는다. process memory, child process, debug log, crash dump로 유출될 가능성이 있다. expiration이 피해 시간을 줄이지만 session이 가진 권한은 그대로다. 그래서 `credential_process 사용 = credential invisible`이라고 쓰면 안 된다.

Strands Box 통합은 더 강한 모델을 제공한다. agent 안에는 placeholder만 두고 egress gateway가 credsd에서 credential을 가져와 outbound request를 SigV4로 서명하거나 bearer token을 header에 주입한다. agent sandbox에는 실물 credential이 놓이지 않는다.[2] 그래도 허용된 host·method·path로 악의적인 요청을 보내는 것은 가능하므로 Dogwood egress policy와 AWS permission scope가 함께 좁아야 한다.

두 방식을 구분해 inventory에 기록한다. 사람 CLI와 trusted local tool은 `credential_process`, untrusted input을 읽는 autonomous agent는 sandbox egress signing을 우선한다. agent가 shell을 통해 host AWS CLI를 호출하거나 socket에 직접 접근하는 우회 경로가 없는지 거부 테스트한다.

## same-UID는 가장 중요한 로컬 위협 경계다

credsd는 kernel-reported uid·pid·executable path와 process tree를 log할 수 있다. 그러나 repository 설명은 agent harness 분류가 heuristic 기반의 best-effort telemetry라고 명시한다.[4] executable 이름이나 parent process만으로 강한 authorization을 만들면 rename, wrapper, plugin host, interpreter 같은 현실적인 변형에 취약하다.

macOS user-scoped 설치와 Linux system service는 socket ownership과 peer credential 처리가 다를 수 있다. 각 platform에서 어떤 user와 group이 socket을 열 수 있는지 확인하고, developer group 전체에 넓게 열지 않는다. container와 namespace를 쓰면 host socket mount 여부를 명시한다. sandbox 내부에 daemon socket을 그대로 mount하면 egress signing의 장점을 잃을 수 있다.

same-UID 위협을 완화하려면 agent를 별도 OS user·container·microVM에 두고 host filesystem과 socket을 직접 보지 못하게 한다. 필요한 credential name과 egress route만 broker한다. 완전한 process isolation이 어렵다면 최소한 agent 전용 credential과 IAM role, short TTL, scope-down policy, CloudTrail alert를 사용한다.

## scope-down은 발급 시점에 권한 상한을 만든다

AWS Security Blog은 agent 환경용 credential을 발급할 때 `sts:GetScopedCredentials`의 inline scope-down policy를 적용할 수 있다고 설명한다. 제한이 local wrapper가 아니라 AWS가 session을 만들 때 적용되므로 credential을 가진 주체가 권한을 넓힐 수 없다.[2] 이것은 daemon local policy보다 강한 cloud-side ceiling이다.

scope-down은 원래 role 권한에 더해지는 교집합이지 role을 대체하지 않는다. agent 전용 role 자체를 업무에 맞게 좁히고, run별 session policy로 resource·action을 더 제한한다. 개발자 full-admin role에서 넓은 credential을 받은 뒤 egress host만 제한하는 구조보다 두 개의 독립 guardrail이 낫다.

policy template에는 target account, region, service, resource tag, path, read/write 구분, maximum session duration을 넣는다. task input으로 resource ARN을 받을 때 wildcard expansion과 path normalization을 검증한다. scope-down 실패 시 broad session으로 fallback하지 않고 요청을 거부한다. 발급 log에 role, policy digest, credential name, expiration, requester process를 남기되 secret value는 기록하지 않는다.

## migration은 원본 제거와 회전을 포함한다

새 profile을 daemon에 넣은 뒤에도 기존 plaintext copy는 유효할 수 있다. AWS Blog은 기존 static IAM access key를 daemon으로 옮긴 뒤 `~/.aws/credentials` entry를 삭제하고 key rotation을 고려하라고 권고한다. backup이나 dotfile에 과거 copy가 남을 수 있기 때문이다.[2]

migration inventory는 `~/.aws/credentials`, login·SSO cache, shell startup file, CI variable, IDE setting, password manager export, backup을 포함한다. SDK credential provider chain에서는 environment variable이나 평문 profile이 daemon보다 우선할 수 있으므로 실제 resolved identity를 확인한다. 제거 전에는 rollback credential을 안전하게 준비하고, 제거 뒤에는 old key를 deactivate·delete한다.

credsd가 import한 source file을 삭제해 주지 않는 경우도 있다. 설치 문서는 private key file을 bootstrap하면 secure storage에 copy하지만 원본 파일은 남는다고 명시한다.[3] “import 성공”을 “source 폐기 완료”로 해석하지 않는다. file owner가 원본을 안전하게 제거하거나 rotate하도록 workflow에 넣는다.

uninstall도 주의해야 한다. 기본 uninstall은 service를 지우지만 sealed credential과 encryption key를 남겨 재설치 시 복구할 수 있다. `--purge-key`는 key를 영구 삭제해 그 아래 credential을 복구 불가능하게 만든다.[3] host 폐기에는 purge 절차를, 일반 troubleshooting에는 복구 가능한 제거 절차를 적용하고 purge 전 credential 종류별 재발급 가능성을 확인한다.

## 감사 로그와 CloudTrail은 다른 증거다

local log의 uid·pid·path는 어느 process가 credential을 요청했는지 보여 준다. CloudTrail은 발급된 AWS session으로 어떤 API가 호출됐는지 보여 준다. 동일 credential을 여러 process가 전달받거나 agent와 사람이 같은 role을 쓰면 두 원장을 확실히 연결하기 어렵다. AWS도 CloudTrail에서 agent와 developer를 구분하려면 agent 전용 IAM role을 쓰라고 권고한다.[2]

권장 correlation record에는 local request ID, timestamp, uid, pid, executable digest, credential name, role ARN, session name, scope-down policy digest, expiration을 넣는다. CloudTrail에는 전용 role·session tag·source identity를 사용해 remote action과 연결한다. pid와 path는 host-local이고 재사용·변경될 수 있으므로 장기 식별자로 쓰지 않는다.

local audit log는 agent가 수정할 수 없는 위치와 권한으로 보관하고 중앙 수집을 고려한다. 하지만 log에 credential response, third-party token, command argument의 secret을 남기지 않는다. daemon 장애와 log upload 실패가 credential 발급을 무조건 중단해야 하는지도 위험도에 따라 정한다. 고위험 agent credential은 감사 불가 상태에서 fail-closed하는 편이 적절할 수 있다.

## workstation 한 대에서 끝까지 재는 파일럿

공개 자료에는 daemon 요청 latency, 동시 요청 처리량, CLI 시작시간 변화, TPM·keychain 실패율이 없다. 운영 효과도 “파일이 사라졌다”가 아니라 credential 발급·회전·폐기 시간과 incident 때 유출 가능한 장기 key 수가 줄었는지로 본다. canary host에서 direct profile과 `credential_process`의 p50·p95 CLI 시작시간, daemon cold start, 동시 agent 요청 오류율, session 갱신 실패, 복구 시간을 비교한다. egress signing은 agent가 실물 credential을 보지 않는 대신 gateway hop과 policy 판단을 추가하므로 별도로 측정한다.

배포 편의는 호환 경로에 따라 갈린다. 사람 CLI는 profile 변경으로 옮기기 쉽지만 autonomous agent는 별도 OS user나 sandbox, socket 비노출, Strands Box route, 전용 role과 scope-down policy가 필요하다. migration은 import→실제 resolved identity 확인→평문 source와 backup 제거→old key deactivate·rotate 순서다. 롤백용으로 평문 장기 key를 다시 만드는 대신 재발급 가능한 break-glass credential을 별도 보관한다. package·on-disk format 변경 전 sealed store 복구를 canary에서 검증하고, host 폐기 때만 `--purge-key`를 승인한다.

도구가 open source라는 사실과 운영비 0은 다르다. preview의 별도 서비스 가격은 공개되지 않았으므로 다음 식으로 비교한다.

`월 추정액 = 관리 host 수 × (배포·upgrade·복구 시간 × 내부 시간단가) + TPM 보완·교체 비용 + 중앙 로그 수집/저장량 × 해당 요율 + Strands Box·sandbox 실행비 + STS·CloudTrail 등 인접 서비스 증가분 - 회전·유출 대응에서 절감된 운영시간 × 내부 시간단가`

file backend 예외와 이중 운영 기간, package 검증, 잃어버린 TPM/keychain 복구도 비용 행으로 둔다. 장기 key 유출 감소율이나 생산성 향상률은 공개 benchmark가 아니므로 예산 절감으로 선반영하지 않는다.

결정은 **지원되는 macOS 또는 TPM 2.0 Linux canary의 조건부 파일럿**이다. package signature와 backend를 확인하고, 사람과 agent에 전용 credential·role을 부여하며, uncontained same-UID agent가 daemon·CLI·profile을 직접 호출하지 못하게 한다. `GetScopedCredentials` 실패 시 broad fallback이 없고, local request와 CloudTrail action을 연결하며, daemon 중단·socket 오류·TPM 손실·upgrade·복구를 연습한다. 30일 동안 평문 source 재출현 0건, broad fallback 0건, p95 credential 획득시간과 복구시간이 팀 기준 이내면 지원 host로 확대한다. Windows·Intel Mac, file backend만 가능한 고위험 host, 강한 same-UID 격리가 없는 autonomous agent는 기다린다.

Credential Daemon은 원격 SaaS credential broker가 아니라 한 사용자·한 machine의 local custody boundary다. 장기 secret을 평문 disk에서 빼고 rotation과 issuance를 중앙화하는 데 가치가 있다. 그러나 host가 신뢰되지 않거나 같은 uid의 agent가 broad session을 요청할 수 있다면 credential theft가 credential misuse로 바뀔 뿐이다. 성공 기준은 `~/.aws` 파일이 비었는지가 아니라, hardware-backed storage, socket 접근, 발급 scope, agent egress, local audit와 CloudTrail이 이어진 하나의 최소 권한 경로가 됐는지다.

## Sources

[1] https://aws.amazon.com/about-aws/whats-new/2026/12/aws-credential-daemon/
[2] https://aws.amazon.com/blogs/security/introducing-aws-credential-daemon/
[3] https://docs.aws.amazon.com/cli/latest/userguide/getting-started-credsd-install.html
[4] https://github.com/aws/credential-daemon

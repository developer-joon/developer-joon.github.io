---
title: 'npm 모노레포 배포를 한 번의 2FA 승인으로 묶을 때 남는 실패 구간'
date: 2026-12-02 04:00:00 +0900
categories: ["개발/도구"]
description: 'npm Staged Publishing Plans의 exact approval set, 최대 100개 제한, 항목별 부분 성공 경계를 구분하고 registry read-back 중심의 monorepo 배포 runbook을 제안한다.'
featured_image: 'https://picsum.photos/seed/npm-staged-publishing-batch-approval/1600/900'
tags: [npm, staged-publishing, publishing-plans, monorepo, 2fa, supply-chain, release-engineering]
---

![숲과 들판 사이로 곧게 이어진 산책로](https://picsum.photos/seed/npm-staged-publishing-batch-approval/1600/900)

2026년 11월 30일 발표된 npm **Staged Publishing Plans**는 여러 staged package version을 하나의 batch로 묶어 한 번의 2FA로 승인하게 한다. npm은 이 승인이 확인 화면에 표시된 정확한 package와 version 집합에 결합된다고 설명한다.[1] Monorepo에서 패키지마다 2FA를 반복하던 부담을 줄이는 변화다. 하지만 “한 번에 승인한다”와 “전부 동시에 공개된다”는 같은 뜻이 아니다.

이 구분을 놓치면 release dashboard가 성공을 표시한 순간 전체 workspace가 같은 상태라고 믿게 된다. 실제 npm 문서는 batch의 각 action이 독립적으로 처리되고, 한 version이 실패해도 다른 version은 성공할 수 있으며, 성공한 action은 되돌리지 않는다고 명시한다.[2] **승인 집합은 고정되지만 공개 결과는 package별로 확정되므로, registry에서 다시 읽어야 한다.**

## Staged Publishing GA와 Publishing Plans rollout

Staged Publishing 자체는 2026년 5월 22일 GA가 됐다. `npm publish`로 즉시 공개하는 대신 `npm stage publish`로 tarball을 stage queue에 올리고, 2FA를 통과한 maintainer가 승인한 뒤 install 가능한 version으로 전환하는 기능이다. npm CLI 11.15.0 이상이 필요하고, 현재 문서는 Node.js 22.14.0 이상도 요구한다.[3][2]

반면 여러 version을 고르는 batch action, 즉 Publishing Plans의 계정별 제공 상태는 다르다. npm 문서는 이 기능이 **점진적으로 배포 중**이라 아직 어떤 계정에는 나타나지 않을 수 있다고 적는다. 현재 문서화된 batch UI는 npmjs.com의 account settings에 있는 **Staged Packages** 화면이다. CLI의 `npm stage approve <stage-id>`는 한 stage ID를 승인하는 명령으로 설명돼 있다.[2]

그래서 rollout 계획은 다음 두 질문을 별도로 답해야 한다.

- 우리 package가 `npm stage publish`와 개별 승인을 사용할 수 있는가?
- 승인 담당자의 npmjs.com 계정에 `Add to batch`, `Approve (N)`, `Reject (N)`가 실제로 보이는가?

첫 질문이 예라고 해서 두 번째도 자동으로 예가 되지는 않는다. Batch UI가 없는 계정에는 기존 개별 승인 절차를 fallback으로 남겨야 한다. 반대로 UI가 보인다는 이유만으로 production monorepo 전체를 곧바로 옮기지 말고, 권한과 registry read-back을 포함한 pilot을 먼저 설계하는 편이 안전하다.

## exact approval set은 무엇을 보장하는가

Publishing Plans의 가장 중요한 보안 경계는 “2FA 한 번”보다 **exact approval set**이다. 승인자는 batch를 만들 때 package name과 version을 선택하고, 최종 확인 대화상자에서 그 목록을 다시 검토한다. 한 번의 2FA는 그때 표시된 정확한 package/version 조합에 묶인다.[1] 나중에 stage queue에 들어온 다른 version이나 선택하지 않은 sibling package까지 포괄하는 wildcard 승인이 아니다.

실무에서는 name과 version만 보지 않는 편이 좋다. npm 화면은 staged 항목의 dist-tag, publisher, SHASUM도 검토하고 필요하면 tarball을 내려받아 확인하도록 안내한다. 선택한 version의 자동 validation이 끝나기 전에는 Approve가 비활성화되며, validation 완료 뒤 화면을 새로 고쳐 상태를 갱신해야 할 수 있다.[2]

이 경계를 release manifest로 옮기면 검토가 선명해진다.

```text
release_id: ui-kit-2026-12-02
expected:
  - package: @acme/tokens
    version: 4.8.0
    dist_tag: latest
    shasum: <reviewed value>
  - package: @acme/components
    version: 9.3.0
    dist_tag: latest
    shasum: <reviewed value>
  - package: @acme/react
    version: 9.3.0
    dist_tag: latest
    shasum: <reviewed value>
```

이 형식은 npm이 제공하는 표준 manifest가 아니라 조직이 보관하는 내부 검토 기록의 예다. 실제 confirmation dialog의 항목 수와 `expected` 집합이 다르면 승인하지 않는 fail-closed gate를 제안한다. Package alias, workspace 이름, repository path가 비슷하더라도 비교 key는 registry의 정확한 package name과 version이어야 한다.

## 최대 100개와 패키지당 한 버전 제한

한 batch에는 최대 **100개 package version**을 넣을 수 있고, 같은 package에서는 version 하나만 선택할 수 있다. 같은 package의 다른 version으로 바꾸려면 먼저 기존 선택을 제거해야 한다.[2] 이 제한은 단순 UI 제약이 아니라 release graph를 나누는 기준이 된다.

101개 workspace를 가진 monorepo라면 batch 두 개가 필요하다. 이때 `1~100`, `101`처럼 디렉터리 순서로 자르기보다 dependency graph와 소비 순서를 기준으로 묶는 편이 낫다. 예를 들어 foundational package와 이를 요구하는 consumer package가 서로 다른 batch에 들어가면, 첫 batch 완료 후 두 번째 batch가 끝나기 전까지 registry에 혼합 상태가 존재할 수 있다.

같은 package의 `2.0.0`과 긴급 수정인 `2.0.1`을 한 batch에 함께 넣어 순차 공개하는 방식도 지원되는 모델이 아니다. 승인 전 validation에서 문제가 발견됐다면 선택 version을 바꾸고 exact set을 다시 검토해야 한다. 이미 일부가 공개된 뒤 수정 version이 필요해졌다면 그것은 원래 batch의 연장이 아니라 별도 release로 다루는 편이 감사 기록과 장애 판단에 유리하다.

100개를 넘는 대형 release에는 다음 분할 원칙을 제안한다.

1. 강하게 결합된 package는 가능하면 같은 batch에 둔다.
2. 각 batch의 expected package/version 집합을 별도 manifest로 고정한다.
3. 앞 batch의 registry read-back이 끝나기 전에는 다음 batch를 승인하지 않는다.
4. 분할 경계에서 구버전 consumer가 신버전 dependency를 받아도 동작하는지 사전에 검사한다.

이 절차는 npm의 공식 원자성 보장이 아니라 부분 공개 위험을 줄이기 위한 운영 제안이다.

## 한 번의 2FA와 원자적 publish는 다르다

GitHub Changelog는 이전의 package별 승인 방식에서 sibling package 사이에 공개 시간차가 생겨 install이 깨질 수 있었다고 설명하고, Publishing Plans를 batch 조정 수단으로 소개한다.[1] 여기서 “single release”라는 표현만 떼어내 database transaction 같은 all-or-nothing 의미로 확대하면 안 된다.

npm의 상세 문서가 규정하는 실제 실패 모델은 **항목별 처리**다. Progress dialog에는 각 version이 Waiting, Processing, Succeeded, Failed 중 하나로 표시된다. 한 항목이 Failed여도 다른 항목은 Succeeded가 될 수 있고, 성공한 publish나 reject는 rollback되지 않는다.[2]

예를 들어 세 package `A@2.0.0`, `B@2.0.0`, `C@2.0.0`을 승인했는데 B만 실패했다고 하자. B가 기존 package라면 registry에는 A와 C가 공개되고 B는 이전 공개 version에 머무는 상태가 될 수 있다. B가 신규 package라면 이전 공개 version 대신 staging 시 생성된 `0.0.0-stage` placeholder만 공개된 상태로 남을 수 있다. 이때 버튼을 다시 누르기 전에 이미 성공한 A와 C를 원래 batch에 재포함한다고 가정하면 안 된다. 화면을 새로 고치고 현재 staged list와 registry를 읽어 남은 실패 항목을 식별해야 한다.

그러므로 “batch 성공”을 boolean 하나로 저장하지 않는다. 최소한 다음 상태를 package/version별로 남기는 방식을 제안한다.

```text
approved_exact_set
registry_visible
expected_dist_tag
observed_dist_tag
metadata_match
install_probe
final_status
```

`final_status`도 `released`, `failed`, `unconfirmed`, `unexpected`처럼 나눈다. Authorization 만료나 결과 미확인 메시지가 나오면 npm 문서가 권하는 대로 화면을 새로 고쳐 현재 상태를 확인한 뒤 새 batch를 시작한다. 결과를 finalize하지 못해 Retry가 제공된 경우에도 Retry를 “다시 publish”로 해석하지 말고 completion 확인 단계로 취급한다.[2]

## registry read-back을 완료 조건으로 둔다

UI의 Succeeded는 중요한 신호지만 consumer가 보는 최종 상태의 유일한 증거로 삼기에는 부족하다. Release 완료 조건은 승인 화면이 아니라 public registry의 package metadata에서 읽은 exact version과 dist-tag가 manifest와 일치하는지로 잡는다. 특히 부분 성공이 허용되는 batch에서는 read-back이 rollback 부재를 드러내는 유일한 공통 분모가 된다.

다음 runbook은 pilot package에서 검증할 registry read-back 예시다. Production package에 적용하기 전에 현재 npm CLI의 출력 형식, authentication, registry propagation 시간을 확인해야 한다.

```bash
set -euo pipefail

registry='https://registry.npmjs.org/'
package='@acme/components'
version='9.3.0'
expected_tag='9.3.0'

observed_version="$(npm view "${package}@${version}" version --registry "$registry")"
test "$observed_version" = "$version"

observed_tag="$(npm view "$package" dist-tags.latest --registry "$registry")"
test "$observed_tag" = "$expected_tag"
```

이 예시는 한 package만 보여 준다. 실제 gate는 manifest의 모든 항목을 순회하되 package name과 version을 신뢰할 수 있는 release metadata에서 읽고 shell injection을 막아야 한다. `latest`가 아닌 `next`, `beta` 같은 tag를 의도했다면 항목별 expected tag를 사용한다. Metadata가 보인다는 사실과 tarball 내용이 검토한 artifact라는 사실도 구분한다. 승인 화면에서 기록한 SHASUM은 registry metadata의 `dist.shasum`과 비교한다. SRI도 검증하려면 승인 전에 `dist.integrity`에 대응하는 SRI 값을 별도로 기록하고 registry metadata의 `dist.integrity`와 동일 필드끼리 비교한다. 격리된 임시 directory에서 exact version을 설치하는 harmless smoke test를 별도 단계로 둘 수도 있다.

Registry propagation이나 일시적 network 오류를 곧바로 publish 실패로 단정하지 않도록 bounded retry를 둘 수 있지만, 시간 제한을 넘기면 성공으로 간주하지 않는다. `unconfirmed`로 멈추고 사람이 registry와 staged 상태를 함께 확인해야 한다. Read-back script가 일부 package만 통과했는데 pipeline 전체를 green으로 만드는 것도 금지한다.

## 부분 성공 뒤 복구하는 순서

부분 성공이 발생하면 첫 행동은 전체 batch 재실행이 아니라 **현재 상태 재구성**이다. 다음 순서는 공식 UI 동작을 바탕으로 한 운영 제안이며, 아직 실행 검증한 절차는 아니다.

1. Progress dialog의 package별 상태와 오류 메시지를 보존한다. Token, OTP, 개인 식별 정보는 기록하지 않는다.
2. Staged Packages 화면을 새로 고쳐 성공 항목이 목록에서 사라졌는지, 실패 항목이 남았는지 확인한다. npm 문서는 성공적으로 publish되거나 reject된 version은 staged list에서 더 이상 보이지 않는다고 설명한다.[2]
3. 원래 exact approval set 전체를 public registry에서 read-back한다. UI 결과와 registry 결과가 다르면 `unconfirmed`로 멈춘다.
4. 성공 항목은 rollback을 기대하지 않고 이미 공개된 release로 취급한다. Dependency compatibility와 dist-tag를 우선 확인한다.
5. 실패 항목은 개별적으로 시도해 더 자세한 오류를 확인한다. 계속 실패하면 package name과 version을 포함해 npm Support에 문의한다.[2]
6. 실패 항목을 새 batch로 묶기 전, 현재 staged 항목과 새 confirmation dialog를 다시 검토한다. 이전 2FA가 새 집합을 승인했다고 간주하지 않는다.
7. 모든 expected package/version과 dist-tag의 registry read-back이 통과한 시점을 release 완료로 기록한다.

이미 공개된 package를 억지로 지우거나 같은 version을 덮어쓰는 것을 자동 복구로 삼지 않는다. Consumer가 중간 상태를 볼 수 있다는 전제로 backward compatibility, optional peer range, feature flag 같은 설계를 앞단에 둬야 한다. Batch approval은 부분 공개 구간을 줄일 수 있지만 없애지는 않는다.

## 도입 체크리스트: 승인보다 관측을 먼저 설계한다

Production 전환은 작은 소유 package로 시작하는 편이 안전하다. 먼저 npm CLI와 Node.js 요구 version을 고정하고, trusted publishing을 사용한다면 workflow가 `npm publish`가 아니라 `npm stage publish`만 수행하도록 권한을 제한할지 검토한다. Staging 자체에는 2FA가 필요하지 않지만 공개 승인에는 maintainer의 2FA가 필요하다.[2][3]

Pilot의 acceptance criterion은 다음처럼 잡을 수 있다.

- 승인 계정에서 batch UI의 점진 배포 여부를 실제로 확인한다.
- Package name, version, dist-tag, publisher, SHASUM 검토 기록을 남긴다.
- Confirmation dialog의 exact set과 내부 manifest가 완전히 일치할 때만 2FA를 진행한다.
- 100개 제한과 package당 한 version 제한을 release planner가 사전에 검사한다.
- Package별 Succeeded와 Failed를 독립 상태로 수집한다.
- 성공분이 rollback되지 않는다는 전제로 부분 성공 fixture와 대응표를 검토한다.
- 모든 항목의 registry metadata, dist-tag, integrity를 read-back한다.
- Read-back 불일치나 미확인 상태에서는 다음 dependent batch를 중단한다.

의도적으로 publish 실패를 만들기 위해 공개 package를 훼손해서는 안 된다. 실패 경로 검증이 필요하면 조직이 소유한 격리 scope와 disposable version을 사용하고, npm 정책과 지원 범위 안에서 수행한다. 실제 failure injection이 승인되지 않았다면 tabletop exercise로 상태 전이와 수동 중단 조건만 검토했다고 명확히 기록한다.

Publishing Plans의 가치는 분명하다. 여러 package를 하나의 검토 단위로 모으고, 사람이 정확한 집합을 확인한 뒤 한 번의 2FA로 release를 시작할 수 있다. 그러나 그 편의가 transaction 보장을 추가하지는 않는다. **Exact approval set은 승인 범위를 고정하고, registry read-back은 실제 공개 결과를 확정한다.** 두 증거를 분리해 보관할 때 batch approval은 빠른 버튼이 아니라 운영 가능한 release control이 된다.

## Sources

[1] https://github.blog/changelog/2026-11-30-npm-batch-approval-releases-for-staged-packages/
[2] https://docs.npmjs.com/staged-publishing
[3] https://github.blog/changelog/2026-05-22-staged-publishing-and-new-install-time-controls-for-npm

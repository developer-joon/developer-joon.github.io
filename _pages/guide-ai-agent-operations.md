---
title: AI 에이전트 운영과 보안
description: AI 에이전트의 도구 권한, 실행 경계와 fail-closed 검증을 운영 관점에서 정리한 가이드입니다.
permalink: /guides/ai-agent-operations/
subtitle: 권한과 실행 경계를 증거로 확인하는 운영 가이드
---

## 범위

AI 에이전트가 호출하는 도구와 관리형 실행 환경의 변경 표면을 구분하고, 승인·권한·회귀 테스트로 위험한 동작을 실행 전에 차단하는 글을 묶습니다.

## 처음 읽을 글

- [관리형 Agent Harness의 기본값이 바뀌면: AgentCore hook으로 fail-closed 회귀 테스트](/blog/agentcore-hooks-fail-closed)

## 핵심 가이드

- [AgentCore hook의 거부 지점과 권한 경계 확인하기](/blog/agentcore-hooks-fail-closed)

## 최신 글

- [AgentCore 관리형 기본값 변경을 canary trace로 검증하기](/blog/agentcore-hooks-fail-closed)

## 관련 태그

`amazon-bedrock-agentcore` · `agent-harness` · `lifecycle-hooks` · `fail-closed` · `regression-test`

[전체 주제 가이드로 돌아가기](/guides/)

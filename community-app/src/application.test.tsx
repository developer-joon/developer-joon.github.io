import { render, screen } from '@testing-library/react'
import { expect, it } from 'vitest'
import { createApplication } from './application'
it('keeps configuration error for Community routes without auth configuration', () => {
  window.history.replaceState({}, '', '/community/')
  render(createApplication({}))
  expect(
    screen.getByRole('heading', { name: '커뮤니티 설정을 확인해 주세요' }),
  ).toBeVisible()
})

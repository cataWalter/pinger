import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ErrorBoundary } from './ErrorBoundary'

function ExplodingChild({ explode }: { explode: boolean }) {
  if (explode) throw new Error('boom panel')
  return <p>Healthy child</p>
}

describe('ErrorBoundary', () => {
  it('catches render errors and recovers when Try again is clicked', () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      let shouldThrow = true
      const { rerender } = render(
        <ErrorBoundary compact title="Timeline panel failed">
          <ExplodingChild explode={shouldThrow} />
        </ErrorBoundary>,
      )
      expect(screen.getByRole('alert')).toBeTruthy()
      expect(screen.getByText('Timeline panel failed')).toBeTruthy()
      expect(screen.getByText('boom panel')).toBeTruthy()

      shouldThrow = false
      rerender(
        <ErrorBoundary compact title="Timeline panel failed">
          <ExplodingChild explode={shouldThrow} />
        </ErrorBoundary>,
      )
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
      expect(screen.getByText('Healthy child')).toBeTruthy()
    } finally {
      consoleError.mockRestore()
    }
  })
})

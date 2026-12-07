import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ErrorNotice } from './ErrorNotice'

afterEach(cleanup)

describe('ErrorNotice', () => {
  it('announces the message without a dismiss button when no handler is given', () => {
    render(<ErrorNotice message="Could not load the room" />)

    expect(screen.getByRole('alert').textContent).toBe('Could not load the room')
    expect(screen.queryByRole('button')).toBeNull()
  })

  it('calls onDismiss from the dismiss button', () => {
    const onDismiss = vi.fn()
    render(<ErrorNotice message="Could not load the room" onDismiss={onDismiss} />)

    fireEvent.click(screen.getByRole('button'))

    expect(onDismiss).toHaveBeenCalledTimes(1)
  })
})

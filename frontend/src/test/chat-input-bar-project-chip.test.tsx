import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ModeSwitcher } from '../main-window/chat/ModeSwitcher'

vi.mock('../ui/sound', () => ({
  playUiSound: vi.fn(),
}))

function renderSwitcher(overrides: Partial<Parameters<typeof ModeSwitcher>[0]> = {}) {
  const props: Parameters<typeof ModeSwitcher>[0] = {
    mode: 'leader',
    executing: false,
    onSetMode: vi.fn(),
    onOpenResearch: vi.fn(async () => {}),
    ...overrides,
  }
  render(<ModeSwitcher {...props} />)
  return props
}

describe('ModeSwitcher', () => {
  it('shows only ClawsNext and ClawsHerdr', () => {
    renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: /ClawsNext · 切换模式/ }))
    const menu = screen.getByRole('menu', { name: '切换模式' })
    expect(menu).toBeTruthy()
    expect(screen.getAllByRole('menuitem')).toHaveLength(1)
    expect(screen.getAllByRole('menuitemradio')).toHaveLength(1)
    expect(screen.getByRole('menuitemradio', { name: /ClawsNext/ })).toBeTruthy()
    expect(screen.getByRole('menuitem', { name: /ClawsHerdr/ })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: /Workflow/ })).toBeNull()
    expect(screen.queryByRole('menuitem', { name: /Custom/ })).toBeNull()
  })

  it('launches the existing ClawsHerdr workspace from the dropdown', async () => {
    const props = renderSwitcher()
    fireEvent.click(screen.getByRole('button', { name: /ClawsNext · 切换模式/ }))
    fireEvent.click(screen.getByRole('menuitem', { name: /ClawsHerdr/ }))
    await waitFor(() => expect(props.onOpenResearch).toHaveBeenCalledTimes(1))
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('returns to ClawsNext leader mode from another backend mode', () => {
    const props = renderSwitcher({ mode: 'workflow' })
    fireEvent.click(screen.getByRole('button', { name: /ClawsNext · 切换模式/ }))
    fireEvent.click(screen.getByRole('menuitemradio', { name: /ClawsNext/ }))
    expect(props.onSetMode).toHaveBeenCalledWith('leader')
  })

  it('locks switching while the backend is executing', () => {
    renderSwitcher({ executing: true })
    const trigger = screen.getByRole('button', {
      name: /ClawsNext · 切换模式/,
    }) as HTMLButtonElement
    expect(trigger.disabled).toBe(true)
    fireEvent.click(trigger)
    expect(screen.queryByRole('menu')).toBeNull()
  })

  it('closes on Escape and returns focus to the trigger', () => {
    renderSwitcher()
    const trigger = screen.getByRole('button', { name: /ClawsNext · 切换模式/ })
    fireEvent.click(trigger)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(trigger)
  })
})

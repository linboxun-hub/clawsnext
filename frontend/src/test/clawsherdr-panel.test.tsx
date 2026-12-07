import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ClawsHerdrPanel } from '../main-window/chat/ClawsHerdrPanel'
import { closeClawsHerdr, embedClawsHerdr } from '../main-window/lib/api'

vi.mock('../main-window/lib/api', () => ({
  embedClawsHerdr: vi.fn(async () => {}),
  closeClawsHerdr: vi.fn(async () => {}),
}))

vi.mock('../core/bridge', () => ({
  listen: vi.fn(async () => () => {}),
}))

afterEach(() => {
  delete (window as Window & { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__
  vi.clearAllMocks()
})

describe('ClawsHerdrPanel', () => {
  it('embeds the same ClawsHerdr preview inside the main window in browser mode', () => {
    render(<ClawsHerdrPanel onClose={vi.fn()} />)
    const frame = screen.getByTitle('ClawsHerdr') as HTMLIFrameElement
    expect(frame.getAttribute('src')).toBe('/clawsherdr/index.html?ui-preview=1&embed=1')
    expect(screen.getByRole('region', { name: 'ClawsHerdr 科研工作台' })).toBeInTheDocument()
    expect(screen.queryByRole('banner')).toBeNull()
    expect(embedClawsHerdr).not.toHaveBeenCalled()
  })

  it('uses the native embedded workspace in Tauri mode', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
    vi.mocked(embedClawsHerdr).mockImplementationOnce(() => new Promise<void>(() => {}))
    render(<ClawsHerdrPanel onClose={vi.fn()} />)
    await waitFor(() => expect(embedClawsHerdr).toHaveBeenCalledTimes(1))
    expect(screen.queryByTitle('ClawsHerdr')).toBeNull()
    expect(screen.getByRole('status')).toHaveTextContent('正在启动完整 ClawsHerdr 工作台')
  })

  it('closes the native workspace when leaving the panel', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true })
    const onClose = vi.fn()
    const view = render(<ClawsHerdrPanel onClose={onClose} />)
    await waitFor(() => expect(embedClawsHerdr).toHaveBeenCalledTimes(1))
    view.unmount()
    await waitFor(() => expect(closeClawsHerdr).toHaveBeenCalledTimes(1))
  })

  it('returns from the embedded preview mode menu', () => {
    const onClose = vi.fn()
    render(<ClawsHerdrPanel onClose={onClose} />)
    fireEvent(window, new MessageEvent('message', { data: { type: 'clawsherdr-return' } }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('closes on Escape', () => {
    const onClose = vi.fn()
    render(<ClawsHerdrPanel onClose={onClose} />)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

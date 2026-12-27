// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import QuickActionMenu from '@/app/reader/components/annotator/QuickActionMenu';
import { eventDispatcher } from '@/utils/event';

const aiSettings = vi.hoisted(() => ({ enabled: true }));

vi.mock('@/hooks/useTranslation', () => ({
  useTranslation: () => (key: string, params?: { action: string }) =>
    key.replace('{{action}}', params?.action ?? ''),
}));
vi.mock('@/hooks/useResponsiveSize', () => ({ useResponsiveSize: (size: number) => size }));
vi.mock('@/context/EnvContext', () => ({ useEnv: () => ({ appService: {} }) }));
vi.mock('@/utils/event', () => ({
  eventDispatcher: { dispatch: vi.fn(), onSync: vi.fn(), offSync: vi.fn() },
}));
vi.mock('@/store/settingsStore', () => ({
  useSettingsStore: () => ({ settings: { globalViewSettings: {}, aiSettings } }),
}));

afterEach(() => {
  cleanup();
  aiSettings.enabled = true;
});

it('explains how to enable AI without replacing the active mode', () => {
  aiSettings.enabled = false;
  const select = vi.fn();
  render(<QuickActionMenu selectedAction='copy' onActionSelect={select} />);
  fireEvent.click(screen.getByRole('menuitem', { name: 'Instant Ask AI' }));
  expect(select).not.toHaveBeenCalled();
  expect(eventDispatcher.dispatch).toHaveBeenLastCalledWith(
    'toast',
    expect.objectContaining({ message: 'Enable AI in Settings' }),
  );
});

it('offers Ask AI in place of instant copy and supports turning it off again', () => {
  const select = vi.fn();
  const close = vi.fn();
  const { rerender } = render(
    <QuickActionMenu selectedAction='copy' onActionSelect={select} setIsDropdownOpen={close} />,
  );
  const ask = () => screen.getByRole('menuitem', { name: 'Instant Ask AI' });
  fireEvent.click(ask());
  expect(select).toHaveBeenCalledWith('askai');
  expect(close).toHaveBeenCalledWith(false);
  rerender(<QuickActionMenu selectedAction='askai' onActionSelect={select} />);
  fireEvent.click(ask());
  expect(eventDispatcher.dispatch).toHaveBeenLastCalledWith(
    'toast',
    expect.objectContaining({ message: 'Instant Ask AI Disabled' }),
  );
});

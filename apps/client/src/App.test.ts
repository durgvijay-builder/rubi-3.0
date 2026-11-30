import { describe, expect, it } from 'vitest';
import { MISSING_KEY_MESSAGE, sumOpenEffort } from '@rubi/shared';
import { resolveTheme } from './context/ThemeContext';
import { parseRouteFromPath, routeToPath } from './hooks/useRoute';
import { isTextEntryTarget } from './lib/a11y';

describe('@rubi/client M1 shell, theme, and routing', () => {
  it('treats form fields as text entry for shortcut suppression', () => {
    expect(isTextEntryTarget(null)).toBe(false);
    expect(isTextEntryTarget({ tagName: 'INPUT' } as unknown as EventTarget)).toBe(true);
    expect(isTextEntryTarget({ tagName: 'DIV' } as unknown as EventTarget)).toBe(false);
    expect(
      isTextEntryTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)
    ).toBe(true);
  });

  it('sums open effort for Total time figures', () => {
    expect(
      sumOpenEffort([
        { status: 'todo', effortMinutes: 60 },
        { status: 'todo', effortMinutes: 45 },
        { status: 'todo', effortMinutes: null }
      ])
    ).toBe(105);
    expect(sumOpenEffort([{ status: 'done', effortMinutes: 90 }])).toBe(0);
    expect(sumOpenEffort([])).toBe(0);
  });

  it('preserves the exact Hard Rule 3 missing key message', () => {
    expect(MISSING_KEY_MESSAGE).toBe('The key is not set. First of all set the key.');
  });

  it('resolves Light, Dark, and System theme preferences accurately', () => {
    expect(resolveTheme('light', true)).toBe('light');
    expect(resolveTheme('dark', false)).toBe('dark');
    expect(resolveTheme('system', true)).toBe('dark');
    expect(resolveTheme('system', false)).toBe('light');
  });

  it('maps routes to and from clean URL paths', () => {
    expect(parseRouteFromPath('/')).toBe('home');
    expect(parseRouteFromPath('/tasks')).toBe('tasks');
    expect(parseRouteFromPath('/models/')).toBe('models');
    expect(parseRouteFromPath('/settings')).toBe('settings');
    expect(routeToPath('home')).toBe('/');
    expect(routeToPath('models')).toBe('/models');
  });
});

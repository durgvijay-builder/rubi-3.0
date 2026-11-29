import { describe, expect, it } from 'vitest';
import { MISSING_KEY_MESSAGE } from '@rubi/shared';
import { resolveTheme } from './context/ThemeContext';
import { parseRouteFromPath, routeToPath } from './hooks/useRoute';

describe('@rubi/client M1 shell, theme, and routing', () => {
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

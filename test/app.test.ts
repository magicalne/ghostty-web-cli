import { describe, expect, test } from 'bun:test';

import {
  generateTabLabel,
  createInitialTabsDocument,
  migrateSessionToTabs,
  readTabsDocument,
  addTabToDocument,
  removeTabFromDocument,
  updateTabLabel,
  updateTabSessionId,
  applyTextModifiers,
  clientToCell,
  consumeModifierState,
  createMobileKeyboardState,
  deriveMobileMode,
  deriveOrientation,
  deriveViewportState,
  encodeSgrMouse,
  encodeTmuxAction,
  formatTmuxPrefixPreset,
  isPhoneSizedTouchDevice,
  isRepeatableInput,
  parseLandscapeOpenPreference,
  parseTmuxPrefixPreset,
  resolveTextKey,
  selectKeyboardLayer,
  setKeyboardVisibility,
  setMobileOrientation,
  setNativeFallbackActive,
  setTmuxPrefixPreset,
  toggleModifierState,
  type ModifierState,
} from '../src/assets/app.ts';

const OFF: ModifierState = { ctrl: 'off', alt: 'off', shift: 'off' };

describe('isPhoneSizedTouchDevice', () => {
  test('enables the custom keyboard for a phone-sized touch viewport', () => {
    expect(
      isPhoneSizedTouchDevice({
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 390,
        viewportHeight: 844,
      }),
    ).toBe(true);
  });

  test('keeps desktop and tablet layouts on larger or non-touch screens', () => {
    expect(
      isPhoneSizedTouchDevice({
        maxTouchPoints: 0,
        coarsePointer: false,
        viewportWidth: 1440,
        viewportHeight: 900,
      }),
    ).toBe(false);

    expect(
      isPhoneSizedTouchDevice({
        maxTouchPoints: 5,
        coarsePointer: true,
        viewportWidth: 1024,
        viewportHeight: 1366,
      }),
    ).toBe(false);
  });
});

describe('modifier state helpers', () => {
  test('cycles ctrl and shift through armed, locked, and off', () => {
    const armedCtrl = toggleModifierState(OFF, 'ctrl');
    expect(armedCtrl).toEqual({ ctrl: 'armed', alt: 'off', shift: 'off' });

    const lockedCtrl = toggleModifierState(armedCtrl, 'ctrl');
    expect(lockedCtrl).toEqual({ ctrl: 'locked', alt: 'off', shift: 'off' });

    const resetCtrl = toggleModifierState(lockedCtrl, 'ctrl');
    expect(resetCtrl).toEqual(OFF);

    const armedShift = toggleModifierState(OFF, 'shift');
    const lockedShift = toggleModifierState(armedShift, 'shift');
    expect(lockedShift).toEqual({ ctrl: 'off', alt: 'off', shift: 'locked' });
  });

  test('consumes only armed modifiers after a key press', () => {
    expect(consumeModifierState({ ctrl: 'armed', alt: 'locked', shift: 'armed' })).toEqual({
      ctrl: 'off',
      alt: 'locked',
      shift: 'off',
    });
  });
});

describe('applyTextModifiers', () => {
  test('passes through unmodified text and clears an armed shift state', () => {
    expect(applyTextModifiers('tmux', { ctrl: 'off', alt: 'off', shift: 'armed' })).toEqual({
      data: 'tmux',
      nextState: OFF,
    });
  });

  test('encodes tmux prefix text entry from a one-shot ctrl modifier', () => {
    expect(applyTextModifiers('b', { ctrl: 'armed', alt: 'off', shift: 'off' })).toEqual({
      data: '\u0002',
      nextState: OFF,
    });
  });

  test('encodes ctrl-space as nul for tmux prefix bindings', () => {
    expect(applyTextModifiers(' ', { ctrl: 'armed', alt: 'off', shift: 'off' })).toEqual({
      data: '\u0000',
      nextState: OFF,
    });
  });

  test('encodes alt prefixes and preserves locked modifiers', () => {
    expect(applyTextModifiers('c', { ctrl: 'locked', alt: 'locked', shift: 'locked' })).toEqual({
      data: '\x1B\u0003',
      nextState: { ctrl: 'locked', alt: 'locked', shift: 'locked' },
    });
  });
});

describe('mobile keyboard state', () => {
  test('defaults portrait sessions to a closed deck and stores preferences separately', () => {
    const state = createMobileKeyboardState({
      enabled: true,
      orientation: 'portrait',
      preferences: {
        landscapeOpen: false,
        prefixPreset: 'ctrl-space',
      },
    });

    expect(state).toMatchObject({
      enabled: true,
      orientation: 'portrait',
      portraitOpen: false,
      landscapeOpen: false,
      fallbackActive: false,
      activeLayer: 'alpha',
      prefixPreset: 'ctrl-space',
    });
    expect(deriveMobileMode(state)).toBe('closed');
  });

  test('restores the previous portrait choice after rotating back from landscape', () => {
    const portraitOpen = setKeyboardVisibility(
      createMobileKeyboardState({
        enabled: true,
        orientation: 'portrait',
        preferences: { landscapeOpen: false },
      }),
      true,
    );

    const landscape = setMobileOrientation(portraitOpen, 'landscape');
    expect(deriveMobileMode(landscape)).toBe('closed');

    const portraitAgain = setMobileOrientation(landscape, 'portrait');
    expect(deriveMobileMode(portraitAgain)).toBe('open');
    expect(portraitAgain.portraitOpen).toBe(true);
    expect(portraitAgain.landscapeOpen).toBe(false);
  });

  test('uses fallback mode without discarding the underlying deck state', () => {
    const openState = setKeyboardVisibility(
      createMobileKeyboardState({
        enabled: true,
        orientation: 'landscape',
      }),
      true,
    );

    const fallbackState = setNativeFallbackActive(openState, true);
    expect(deriveMobileMode(fallbackState)).toBe('fallback');

    const restored = setNativeFallbackActive(fallbackState, false);
    expect(deriveMobileMode(restored)).toBe('open');
    expect(restored.landscapeOpen).toBe(true);
  });


  test('tracks layer and prefix selections independently', () => {
    const initial = createMobileKeyboardState({
      enabled: true,
      orientation: 'portrait',
    });

    const layerSelected = selectKeyboardLayer(initial, 'tmux');
    const prefixSelected = setTmuxPrefixPreset(layerSelected, 'ctrl-a');

    expect(prefixSelected.activeLayer).toBe('tmux');
    expect(prefixSelected.prefixPreset).toBe('ctrl-a');
  });

  test('preserves layer and prefix selections across orientation changes', () => {
    const initial = createMobileKeyboardState({
      enabled: true,
      orientation: 'portrait',
      preferences: { landscapeOpen: false, prefixPreset: 'ctrl-space' },
    });

    const configured = setTmuxPrefixPreset(selectKeyboardLayer(initial, 'tmux'), 'ctrl-a');
    const landscape = setMobileOrientation(configured, 'landscape');
    const portraitAgain = setMobileOrientation(landscape, 'portrait');

    expect(landscape.activeLayer).toBe('tmux');
    expect(landscape.prefixPreset).toBe('ctrl-a');
    expect(portraitAgain.activeLayer).toBe('tmux');
    expect(portraitAgain.prefixPreset).toBe('ctrl-a');
  });
});

describe('orientation and viewport helpers', () => {
  test('derives orientation from the current viewport shape', () => {
    expect(deriveOrientation({ viewportWidth: 390, viewportHeight: 844 })).toBe('portrait');
    expect(deriveOrientation({ viewportWidth: 844, viewportHeight: 390 })).toBe('landscape');
  });

  test('tracks a larger viewport after rotation and detects native keyboard shrink', () => {
    expect(
      deriveViewportState({
        maxViewportHeight: 844,
        viewportHeight: 660,
      }),
    ).toEqual({
      maxViewportHeight: 844,
      viewportHeight: 660,
      keyboardOpen: true,
    });

    expect(
      deriveViewportState({
        maxViewportHeight: 844,
        viewportHeight: 915,
      }),
    ).toEqual({
      maxViewportHeight: 915,
      viewportHeight: 915,
      keyboardOpen: false,
    });
  });
});

describe('text key resolution', () => {
  test('resolves shifted alpha keys for momentary shift input', () => {
    expect(resolveTextKey({ normal: 'a', shifted: 'A' }, 'armed')).toEqual({
      output: 'A',
      label: 'A',
      ariaLabel: undefined,
    });
  });

  test('resolves shifted symbol variants while keeping explicit labels', () => {
    expect(resolveTextKey({ normal: '1', shifted: '!', label: '1' }, 'locked')).toEqual({
      output: '!',
      label: '1',
      ariaLabel: undefined,
    });

    expect(resolveTextKey({ normal: ' ', shifted: ' ', label: 'Space' }, 'locked')).toEqual({
      output: ' ',
      label: 'Space',
      ariaLabel: undefined,
    });
  });
});

describe('tmux prefix and repeat helpers', () => {
  test('parses persisted prefix and landscape preferences defensively', () => {
    expect(parseTmuxPrefixPreset('ctrl-a')).toBe('ctrl-a');
    expect(parseTmuxPrefixPreset('unexpected')).toBe('ctrl-space');
    expect(parseLandscapeOpenPreference('false')).toBe(false);
    expect(parseLandscapeOpenPreference('unexpected')).toBe(true);
  });

  test('formats prefix labels and encodes tmux shortcut sequences', () => {
    expect(formatTmuxPrefixPreset('ctrl-space')).toBe('Ctrl-Space');
    expect(encodeTmuxAction('prefix', 'ctrl-b')).toBe('\u0002');
    expect(encodeTmuxAction('split-vertical', 'ctrl-a')).toBe('\u0001%');
    expect(encodeTmuxAction('pane-left', 'ctrl-b')).toBe('\u0002\u001b[D');
    expect(encodeTmuxAction('pane-down', 'ctrl-space')).toBe('\u0000\u001b[B');
    expect(encodeTmuxAction('copy-mode', 'ctrl-space')).toBe('\u0000[');
  });

  test('repeats only navigation and backspace inputs', () => {
    expect(isRepeatableInput({ kind: 'special', action: 'backspace' })).toBe(true);
    expect(isRepeatableInput({ kind: 'special', action: 'arrow-left' })).toBe(true);
    expect(isRepeatableInput({ kind: 'special', action: 'tab' })).toBe(false);
    expect(isRepeatableInput({ kind: 'tmux', action: 'pane-left' })).toBe(false);
    expect(isRepeatableInput({ kind: 'tmux', action: 'pane-next' })).toBe(false);
    expect(isRepeatableInput({ kind: 'tmux', action: 'split-horizontal' })).toBe(false);
    expect(isRepeatableInput({ kind: 'text' })).toBe(false);
  });
});


describe('tab label generation', () => {
  test('generates labels from index', () => {
    expect(generateTabLabel(1)).toBe('Tab 1');
    expect(generateTabLabel(3)).toBe('Tab 3');
  });
});

describe('tabs document migration', () => {
  test('migrates from an existing session id', () => {
    const doc = migrateSessionToTabs('abc-123');
    expect(doc.activeTabId).toBe('abc-123');
    expect(doc.nextGeneratedIndex).toBe(2);
    expect(doc.tabs).toHaveLength(1);
    expect(doc.tabs[0].id).toBe('abc-123');
    expect(doc.tabs[0].label).toBe('Tab 1');
    expect(doc.tabs[0].labelSource).toBe('generated');
  });

  test('creates a fresh document when no session id exists', () => {
    const doc = migrateSessionToTabs(null);
    expect(doc.activeTabId).toBeTruthy();
    expect(doc.nextGeneratedIndex).toBe(2);
    expect(doc.tabs).toHaveLength(1);
  });
});

describe('tabs document operations', () => {
  test('adds a tab with a generated label', () => {
    const doc = createInitialTabsDocument('id-1');
    const { updatedDoc, newTab } = addTabToDocument(doc);
    expect(updatedDoc.tabs).toHaveLength(2);
    expect(updatedDoc.nextGeneratedIndex).toBe(3);
    expect(newTab.label).toBe('Tab 2');
    expect(newTab.labelSource).toBe('generated');
    expect(updatedDoc.activeTabId).toBe('id-1');
  });

  test('removes a non-active tab and keeps active', () => {
    const doc = createInitialTabsDocument('id-1');
    const { updatedDoc } = addTabToDocument(doc);
    const secondId = updatedDoc.tabs[1].id;
    const result = removeTabFromDocument(updatedDoc, secondId);
    expect(result).not.toBeNull();
    expect(result!.tabs).toHaveLength(1);
    expect(result!.activeTabId).toBe('id-1');
  });

  test('removes active tab and selects the next tab', () => {
    const doc = createInitialTabsDocument('id-1');
    const { updatedDoc } = addTabToDocument(doc);
    const result = removeTabFromDocument(updatedDoc, 'id-1');
    expect(result).not.toBeNull();
    expect(result!.activeTabId).toBe(updatedDoc.tabs[1].id);
  });

  test('removes last tab and returns null', () => {
    const doc = createInitialTabsDocument('id-1');
    const result = removeTabFromDocument(doc, 'id-1');
    expect(result).toBeNull();
  });

  test('removing non-existent tab returns doc unchanged', () => {
    const doc = createInitialTabsDocument('id-1');
    const result = removeTabFromDocument(doc, 'nonexistent');
    expect(result).toBe(doc);
  });

  test('updates tab label', () => {
    const doc = createInitialTabsDocument('id-1');
    const updated = updateTabLabel(doc, 'id-1', 'logs', 'terminal');
    expect(updated.tabs[0].label).toBe('logs');
    expect(updated.tabs[0].labelSource).toBe('terminal');
  });

  test('updates session id and active tab id', () => {
    const doc = createInitialTabsDocument('old-id');
    const updated = updateTabSessionId(doc, 'old-id', 'new-id');
    expect(updated.tabs[0].id).toBe('new-id');
    expect(updated.activeTabId).toBe('new-id');
  });

  test('updates session id without affecting active tab when not matching', () => {
    const doc = createInitialTabsDocument('id-1');
    const { updatedDoc } = addTabToDocument(doc);
    const secondId = updatedDoc.tabs[1].id;
    const updated = updateTabSessionId(updatedDoc, secondId, 'new-id');
    expect(updated.activeTabId).toBe('id-1');
    expect(updated.tabs[1].id).toBe('new-id');
  });
});

describe('clientToCell', () => {
  test('converts client coordinates to 1-based cell position', () => {
    const result = clientToCell(50, 30, 0, 0, 10, 20, 80, 24);
    expect(result.col).toBe(6);  // floor(50/10) + 1
    expect(result.row).toBe(2);  // floor(30/20) + 1
  });

  test('clamps to minimum col/row of 1', () => {
    const result = clientToCell(-5, -10, 0, 0, 10, 20, 80, 24);
    expect(result.col).toBe(1);
    expect(result.row).toBe(1);
  });

  test('clamps to maximum cols/rows', () => {
    const result = clientToCell(9999, 9999, 0, 0, 10, 20, 80, 24);
    expect(result.col).toBe(80);
    expect(result.row).toBe(24);
  });

  test('accounts for rect offset', () => {
    const result = clientToCell(110, 50, 10, 10, 10, 20, 80, 24);
    expect(result.col).toBe(11);  // floor((110-10)/10) + 1
    expect(result.row).toBe(3);   // floor((50-10)/20) + 1
  });
});

describe('encodeSgrMouse', () => {
  test('encodes left-button press', () => {
    expect(encodeSgrMouse(0, 5, 10, false)).toBe('\x1b[<0;5;10M');
  });

  test('encodes left-button release', () => {
    expect(encodeSgrMouse(0, 5, 10, true)).toBe('\x1b[<0;5;10m');
  });

  test('encodes motion (button + 32)', () => {
    expect(encodeSgrMouse(32, 40, 12, false)).toBe('\x1b[<32;40;12M');
  });

  test('encodes scroll up (button 64)', () => {
    expect(encodeSgrMouse(64, 1, 1, false)).toBe('\x1b[<64;1;1M');
  });

  test('encodes scroll down (button 65)', () => {
    expect(encodeSgrMouse(65, 1, 1, false)).toBe('\x1b[<65;1;1M');
  });
});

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
  deriveOrientation,
  deriveViewportState,
  encodeSgrMouse,
  isCellInSelection,
  isPhoneSizedTouchDevice,
  isRepeatableInput,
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

describe('repeat helpers', () => {
  test('repeats only navigation and backspace inputs', () => {
    expect(isRepeatableInput({ kind: 'special', action: 'backspace' })).toBe(true);
    expect(isRepeatableInput({ kind: 'special', action: 'arrow-left' })).toBe(true);
    expect(isRepeatableInput({ kind: 'special', action: 'tab' })).toBe(false);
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

describe('isCellInSelection', () => {
  const range = { start: { x: 4, y: 2 }, end: { x: 7, y: 4 } };

  test('accepts cells on the start row from the start column onward', () => {
    expect(isCellInSelection(4, 2, range)).toBe(true);
    expect(isCellInSelection(79, 2, range)).toBe(true);
    expect(isCellInSelection(3, 2, range)).toBe(false);
  });

  test('accepts every cell on fully covered middle rows', () => {
    expect(isCellInSelection(0, 3, range)).toBe(true);
    expect(isCellInSelection(40, 3, range)).toBe(true);
  });

  test('accepts cells on the end row up to the end column', () => {
    expect(isCellInSelection(7, 4, range)).toBe(true);
    expect(isCellInSelection(0, 4, range)).toBe(true);
    expect(isCellInSelection(8, 4, range)).toBe(false);
  });

  test('rejects rows outside the range and single-cell selections', () => {
    expect(isCellInSelection(10, 1, range)).toBe(false);
    expect(isCellInSelection(10, 5, range)).toBe(false);

    const single = { start: { x: 5, y: 0 }, end: { x: 5, y: 0 } };
    expect(isCellInSelection(5, 0, single)).toBe(true);
    expect(isCellInSelection(4, 0, single)).toBe(false);
    expect(isCellInSelection(6, 0, single)).toBe(false);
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

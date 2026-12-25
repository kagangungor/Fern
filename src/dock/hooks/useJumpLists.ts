import { useMemo, useRef } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { itemKey } from '../identity';
import { isInternalDockApp } from '../contextMenuHelpers';
import { createJumpListLoader, type JumpSection } from '../jumpList';
import type { AppInfo } from '../types';

interface UseJumpListsOptions {
  showTasks: boolean;
  showRecent: boolean;
}

export function useJumpLists(options: UseJumpListsOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  return useMemo(() => {
    const loader = createJumpListLoader();
    const request = (app: AppInfo) => {
      const { showTasks: tasks, showRecent: recent } = optionsRef.current;
      if (isInternalDockApp(app) || (!tasks && !recent)) return null;
      const read = async () =>
        (await invoke<JumpSection[] | null>('get_jump_list', {
          path: app.path,
          args: app.args ?? null,
          hwnd: app.hwnd ?? null,
          tasks,
          recent,
        })) ?? [];
      return { key: `${tasks} ${recent} ${itemKey(app)}`, read };
    };
    return {
      /** The button is going down on an app: a head start before its menu opens on the release. */
      prepare: (app: AppInfo) => {
        const wanted = request(app);
        if (wanted) loader.prepare(wanted.key, wanted.read);
      },
      /** What the menu opens with. `onLate` gets a list that took longer than the menu waits. */
      open: async (app: AppInfo | null, onLate: (list: JumpSection[]) => void): Promise<JumpSection[]> => {
        const wanted = app && request(app);
        return wanted ? loader.open(wanted.key, wanted.read, onLate) : [];
      },
    };
  }, []);
}

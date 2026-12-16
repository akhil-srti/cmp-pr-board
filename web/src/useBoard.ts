import { useCallback, useEffect, useState } from 'react';
import type { BoardResponse } from '../../shared/types.ts';

/**
 * Data only refreshes on page load and on "Sync now" - there is no polling.
 * On load we show the server's cached snapshot right away, then ask it to sync.
 */
export function useBoard() {
  const [board, setBoard] = useState<BoardResponse | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);

  const load = useCallback(async (init?: RequestInit) => {
    try {
      const res = await fetch(init ? '/api/sync' : '/api/board', init);
      if (!res.ok) throw new Error(`API ${res.status}`);
      setBoard((await res.json()) as BoardResponse);
      setFetchError(null);
    } catch (err) {
      setFetchError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const syncNow = useCallback(async () => {
    setSyncing(true);
    await load({ method: 'POST' });
    setSyncing(false);
  }, [load]);

  useEffect(() => {
    void load().then(syncNow);
  }, [load, syncNow]);

  return { board, fetchError, syncing: syncing || Boolean(board?.syncing), syncNow };
}

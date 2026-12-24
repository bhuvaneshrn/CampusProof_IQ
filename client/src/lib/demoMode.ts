import { useEffect, useState } from 'react';

const DEMO_KEY = 'cp_demo_hide_lost_files';

/**
 * Demo/recording switch: open the app with ?demo=1 to hide lost-file badges on the T&P review queue and the
 * recruiter screens; ?demo=0 turns it off again. Off by default and kept only for the browser tab
 * (sessionStorage), so the real warning is never hidden for normal users.
 */
export const useHideLostFiles = (): boolean => {
  const [hide, setHide] = useState(false);
  useEffect(() => {
    try {
      const flag = new URLSearchParams(window.location.search).get('demo');
      if (flag === '1') sessionStorage.setItem(DEMO_KEY, '1');
      if (flag === '0') sessionStorage.removeItem(DEMO_KEY);
      setHide(sessionStorage.getItem(DEMO_KEY) === '1');
    } catch {
      setHide(false);
    }
  }, []);
  return hide;
};

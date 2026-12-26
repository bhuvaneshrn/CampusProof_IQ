'use client';

import { App } from '../App';
import { ServerWakingNotice } from '../components/LoadStates';

export default function Page() {
  return (
    <>
      <ServerWakingNotice />
      <App />
    </>
  );
}

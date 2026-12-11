"use client";

import { useCallback, useEffect, useState } from "react";
import {
  LEGAL_ACCEPTANCE_KEY,
  acceptanceRecord,
  acceptedCurrent,
  readAcceptance,
  type LegalAcceptance,
} from "./acceptance";

const CHANGED = "ruma-legal-acceptance-changed";

/** This device's acceptance of the current Terms and Privacy Policy. */
export function useLegalAcceptance() {
  const [record, setRecord] = useState<LegalAcceptance | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const sync = () => setRecord(readAcceptance(localStorage.getItem(LEGAL_ACCEPTANCE_KEY)));
    /* eslint-disable react-hooks/set-state-in-effect --
       localStorage only exists after mount. */
    sync();
    setLoaded(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // Keeps every mounted copy (welcome screen, global gate, other tabs) in step.
    window.addEventListener(CHANGED, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(CHANGED, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  const accept = useCallback(() => {
    localStorage.setItem(LEGAL_ACCEPTANCE_KEY, JSON.stringify(acceptanceRecord()));
    window.dispatchEvent(new Event(CHANGED));
  }, []);

  return { record, accepted: acceptedCurrent(record), loaded, accept };
}

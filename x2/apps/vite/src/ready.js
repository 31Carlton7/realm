import { useEffect } from "react";
export function useReady(name) {
  useEffect(() => { document.body.dataset.ready = name; }, [name]);
}

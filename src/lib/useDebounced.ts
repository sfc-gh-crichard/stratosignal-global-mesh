import { useEffect, useState } from 'react';

/** `value`, settled for `ms`: heavy recomputes follow slider drags without running on every tick. */
export function useDebounced<T>(value: T, ms = 120): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms);
    return () => clearTimeout(id);
  }, [value, ms]);
  return v;
}

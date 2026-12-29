import { useReady } from "../ready.js";
const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, name: `Item ${i}`, price: (i * 7.31) % 100 }));
export default function List() {
  useReady("list");
  return <main><h1>List</h1><table><tbody>{rows.map((r) => <tr key={r.id}><td>{r.id}</td><td>{r.name}</td><td>{r.price.toFixed(2)}</td></tr>)}</tbody></table></main>;
}

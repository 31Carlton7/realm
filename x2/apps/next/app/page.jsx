import Counter from "./counter";
import Ready from "./ready";
export default function Home() {
  return (
    <main>
      <h1 id="mark">HOME-MARK-0</h1>
      <Counter />
      <Ready name="home" />
    </main>
  );
}

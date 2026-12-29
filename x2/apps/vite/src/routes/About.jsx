import { useReady } from "../ready.js";
export default function About() {
  useReady("about");
  return <main><h1>About</h1>{Array.from({ length: 20 }, (_, i) => <p key={i}>Paragraph {i} about this sample app, written to give the page some text to lay out.</p>)}</main>;
}

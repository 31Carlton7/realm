import Ready from "../ready";
export default function About() {
  return <main><h1>About</h1>{Array.from({ length: 20 }, (_, i) => <p key={i}>Paragraph {i} about this sample app, written to give the page some text to lay out.</p>)}<Ready name="about" /></main>;
}

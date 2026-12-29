import { StrictMode, lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Link } from "react-router";
import Home from "./Home.jsx";

const About = lazy(() => import("./routes/About.jsx"));
const Settings = lazy(() => import("./routes/Settings.jsx"));
const List = lazy(() => import("./routes/List.jsx"));
const Form = lazy(() => import("./routes/Form.jsx"));
const Chart = lazy(() => import("./routes/Chart.jsx"));

createRoot(document.getElementById("root")).render(
  <StrictMode>
    <BrowserRouter>
      <nav>{["/", "/about", "/settings", "/list", "/form", "/chart"].map((p) => <Link key={p} to={p}>{p} </Link>)}</nav>
      <Suspense fallback={<p>Loading</p>}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/about" element={<About />} />
          <Route path="/settings" element={<Settings />} />
          <Route path="/list" element={<List />} />
          <Route path="/form" element={<Form />} />
          <Route path="/chart" element={<Chart />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  </StrictMode>,
);

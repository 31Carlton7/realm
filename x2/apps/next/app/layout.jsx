import Link from "next/link";
export const metadata = { title: "x2 next" };
export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body>
        <nav>{["/", "/about", "/settings", "/list", "/form", "/chart"].map((p) => <Link key={p} href={p}>{p} </Link>)}</nav>
        {children}
      </body>
    </html>
  );
}

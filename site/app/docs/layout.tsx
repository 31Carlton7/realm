import { Subpage } from "@/components/landing/Subpage"

/** Every docs page: the site's header, column and foot. The pages under `(pages)` add the docs' map beside them. */
export default function DocsLayout({ children }: { children: React.ReactNode }) {
  return <Subpage current="docs">{children}</Subpage>
}

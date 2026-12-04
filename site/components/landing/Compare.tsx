import { inline } from "@/components/changelog/Prose"
import { comparison } from "@/content/home"

import s from "./landing.module.css"

/** The same jobs done in Realm and in a terminal. On a phone each row stacks, and its cells name their column. */
export function Compare() {
  return (
    <section className={s.compare} aria-labelledby="compare-title">
      <div className={s.column}>
        <h2 className={s.h2} id="compare-title">
          <span className={s.h2Quiet}>Realm and the terminal.</span> The same agents, with the work around them kept in one
          place.
        </h2>
        <table>
          <thead>
            <tr>
              <th scope="col">
                <span className="sr-only">Task</span>
              </th>
              <th scope="col">In Realm</th>
              <th scope="col">In a terminal</th>
            </tr>
          </thead>
          <tbody>
            {comparison.map(({ task, realm, terminal }) => (
              <tr key={task}>
                <th scope="row">{task}</th>
                <td data-label="In Realm:">{inline(realm)}</td>
                <td data-label="In a terminal:">{inline(terminal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

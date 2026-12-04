import { inline } from "@/components/changelog/Prose"
import u from "@/components/site/site.module.css"
import { comparison } from "@/content/home"

import s from "./landing.module.css"

/** The same jobs done in Realm and in a terminal, one row each, the Realm column on a faint fill. */
export function Compare() {
  return (
    <section className={`${u.wrap} ${s.comparison}`} aria-labelledby="compare-title">
      <div className={s.comparisonHead}>
        <h2 className={u.h2} id="compare-title">
          Realm and the terminal.
        </h2>
        <p className={u.lede}>The same agents, with the work around them kept in one place.</p>
      </div>
      <table aria-labelledby="compare-title">
        <thead>
          <tr>
            <th scope="col">Task</th>
            <th scope="col">In Realm</th>
            <th scope="col">In a terminal</th>
          </tr>
        </thead>
        <tbody>
          {comparison.map(({ task, realm, terminal }) => (
            <tr key={task}>
              <th scope="row">{task}</th>
              <td>{inline(realm)}</td>
              <td>{inline(terminal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

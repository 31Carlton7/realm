import { Mark } from "@/components/landing/Mark"
import { comparison } from "@/content/home"

import { Nodes } from "./Parts"
import s from "./ruled.module.css"

/** The same jobs in Realm and in a terminal, one row each, on the page's own lines. */
export function Versus() {
  return (
    <section className={`${s.join} ${s.versus}`} aria-labelledby="versus-title">
      <Nodes />
      <div className={s.sectionHead}>
        <h2 className={s.h2} id="versus-title">
          Realm and the terminal.
        </h2>
        <p>The same coding agents, with two ways to work with them.</p>
      </div>
      <table aria-labelledby="versus-title">
        <thead>
          <tr>
            <td />
            <th scope="col">
              <span>
                <Mark />
                Realm
              </span>
            </th>
            <th scope="col">
              <span>
                <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <rect x="1.5" y="2.5" width="13" height="11" rx="2.6" />
                  <path d="m4.6 6 2 2-2 2M8.6 10.2h2.8" />
                </svg>
                Terminal
              </span>
            </th>
          </tr>
        </thead>
        <tbody>
          {comparison.map(({ task, realm, terminal }) => (
            <tr key={task}>
              <th scope="row">{task}</th>
              <td>{realm}</td>
              <td>{terminal}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  )
}

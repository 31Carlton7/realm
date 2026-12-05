import { Icon, type IconName } from "@realm/ui";

const roles: readonly [RegExp, IconName][] = [
  [/\b(?:security|auth(?:entication|orization)?)\b/i, "delegationSecurity"],
  [/\b(?:tests?|testing|coverage|specs?|specification)\b/i, "testTube"],
  [/\b(?:docs?|documentation|readme|changelog)\b/i, "library-page"],
  [/\b(?:review|audit)\b/i, "delegationSecurity"],
  [/\b(?:fix|bugs?|debug)\b/i, "bug"],
  [/\b(?:search|explore|research)\b/i, "search"],
  [/\b(?:build|edit|implement)\b/i, "tool"],
];

export function delegationRoleIcon(title: string): IconName {
  return roles.find(([keywords]) => keywords.test(title))?.[1] ?? "plan";
}

export function DelegationRoleGlyph({ title }: { title: string }) {
  return <span className="delegation-role-glyph" aria-hidden="true"><Icon name={delegationRoleIcon(title)} size={14} /></span>;
}

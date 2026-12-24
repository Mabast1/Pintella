// HTML for the Groups section of the organization console. Owners and admins only.
import { escapeHtml as e } from '../pages'
import {
  ROLE_LABEL,
  avatar,
  canManage,
  confirm,
  hidden,
  plural,
  shell,
  type Frame
} from './company-pages'
import type { GroupMember, OrgGroup, OrgMember } from './types'
import { GROUP_DESCRIPTION_MAX, GROUP_NAME_MAX } from './validate'

const members = (count: number) => plural(count, 'member')
const shown = (person: { name: string | null; email: string }) => person.name ?? person.email

/** `draft` is what was typed into a form that was refused; it wins over the saved values. */
function fields(group?: OrgGroup, draft?: { name: string; description: string }): string {
  const name = draft?.name ?? group?.name ?? ''
  const description = draft?.description ?? group?.description ?? ''
  return `<div><label for="group-name">Name</label><input id="group-name" name="name" type="text" autocomplete="off" maxlength="${GROUP_NAME_MAX}" value="${e(name)}" placeholder="For example: Finance" required></div>
<div><label for="group-description">Description</label><textarea id="group-description" name="description" maxlength="${GROUP_DESCRIPTION_MAX}" placeholder="Who is in this group and what it is for">${e(description)}</textarea><p class="hint">Optional. Up to ${GROUP_DESCRIPTION_MAX} characters.</p></div>`
}

export function groupsPage(frame: Frame, groups: OrgGroup[]): string {
  const { org } = frame
  const base = `/company/${e(org.slug ?? '')}/groups`
  const rows = groups
    .map(
      (
        group
      ) => `<tr><td class="main trunc" title="${e(group.name)}"><span class="nm">${e(group.name)}</span></td>
<td data-l="Description" class="trunc" title="${e(group.description)}">${group.description ? e(group.description) : '<span class="muted">None</span>'}</td>
<td data-l="Members">${e(members(group.memberCount))}</td>
<td class="act"><a class="btn sm" href="${base}/${e(group.id)}">${canManage(org) ? 'Manage' : 'View'}<span class="skip"> ${e(group.name)}</span></a></td></tr>`
    )
    .join('')
  const create = canManage(org)
    ? `<div class="card"><h2>New group</h2>
<form method="post" action="${base}" style="margin-top:14px"><div class="stack">${fields(undefined, frame.flash?.draft)}
<div><button class="btn primary" type="submit">Create group</button></div></div></form></div>`
    : ''
  return shell(
    frame,
    'groups',
    'Groups',
    `<div class="head"><div><h1>Groups</h1><p class="sub">Put people in a group, then share knowledge folders and files with the whole group at once.</p></div></div>
${create}
<section class="section"><h2>Groups<span class="count">${groups.length}</span></h2>
${
  groups.length
    ? `<div class="panel"><table class="cards"><thead><tr><th>Name</th><th>Description</th><th>Members</th><th class="act"><span class="skip">Actions</span></th></tr></thead><tbody>${rows}</tbody></table></div>`
    : '<div class="card empty"><strong>No groups yet</strong>Create a group for a team or a department, then add its people.</div>'
}</section>`
  )
}

function memberRows(self: string, members: GroupMember[], manage: boolean): string {
  return members
    .map((member) => {
      const remove = manage
        ? `<td class="act"><form class="inline" method="post" action="${self}/members/remove">${hidden('userId', member.userId)}<button class="btn sm danger" type="submit">Remove<span class="skip"> ${e(shown(member))}</span></button></form></td>`
        : ''
      return `<tr><td class="main"><div class="person">${avatar(member.name, member.email)}<span class="nm">${e(member.name ?? member.email.split('@')[0])}</span></div></td>
<td data-l="Email" class="under trunc" title="${e(member.email)}">${e(member.email)}</td>
<td data-l="Role">${e(ROLE_LABEL[member.role] ?? member.role)}</td>${remove}</tr>`
    })
    .join('')
}

/** `orgMembers` is the organization's roster; active people not yet in the group can be added. */
export function groupPage(frame: Frame, group: OrgGroup, orgMembers: OrgMember[]): string {
  const { org } = frame
  const base = `/company/${e(org.slug ?? '')}/groups`
  const self = `${base}/${e(group.id)}`
  const manage = canManage(org)
  const inGroupNow = group.members ?? []
  const inGroup = new Set(inGroupNow.map((member) => member.userId))
  const candidates = orgMembers.filter(
    (member) => member.status === 'active' && !inGroup.has(member.userId)
  )
  const picks = candidates
    .map(
      (member) =>
        `<li><label><input type="checkbox" name="userId" value="${e(member.userId)}"><span>${e(member.name ? `${member.name} (${member.email})` : member.email)}${member.role === 'guest' ? ' <span class="pill quiet">Guest</span>' : ''}</span></label></li>`
    )
    .join('')
  const add = !manage
    ? ''
    : candidates.length
      ? `<div class="card"><h2>Add people</h2><p class="lead">Active members of ${e(org.name)} who are not in this group yet. They get what is shared with the group right away.</p>
<form method="post" action="${self}/members/add" style="margin-top:14px"><ul class="picks">${picks}</ul><button class="btn primary" type="submit">Add to group</button></form></div>`
      : `<div class="card"><h2>Add people</h2><p class="lead">Every active member of ${e(org.name)} is already in this group. Invite more people on the Members page.</p></div>`
  const details = manage
    ? `<div class="card"><h2>Name and description</h2>
<form method="post" action="${self}/update" style="margin-top:14px"><div class="stack">${fields(group, frame.flash?.draft)}
<div><button class="btn primary" type="submit">Save group</button></div></div></form></div>`
    : ''
  const remove = manage
    ? `<div class="card"><div class="setting"><div><h2>Delete group</h2><p class="lead">Deletes the group and removes its knowledge shares. People who could open a folder or file only through this group lose that access. Nobody is removed from the organization.</p></div>
${confirm({ label: 'Delete group', question: `Delete ${group.name}? Its knowledge shares are removed. This cannot be undone.`, action: `${self}/delete`, button: 'Yes, delete group' })}</div></div>`
    : ''
  return shell(
    frame,
    'groups',
    group.name,
    `<a class="back" href="${base}">&larr; Groups</a>
<h1>${e(group.name)}</h1><p class="sub">${group.description ? `${e(group.description)} · ` : ''}${e(members(group.memberCount))}</p>
${details}
<section class="section"><h2>People in this group<span class="count">${inGroupNow.length}</span></h2>
${
  inGroupNow.length
    ? `<div class="panel"><table class="cards"><thead><tr><th>Name</th><th>Email</th><th>Role</th>${manage ? '<th class="act"><span class="skip">Actions</span></th>' : ''}</tr></thead><tbody>${memberRows(self, inGroupNow, manage)}</tbody></table></div>`
    : '<div class="card empty"><strong>Nobody is in this group yet</strong>Add people below.</div>'
}</section>
${add}${remove}`,
    true
  )
}

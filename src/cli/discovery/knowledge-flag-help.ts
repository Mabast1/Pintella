// OctoTEK: what each option of the `knowledge` commands means, so help never shows a bare flag name.
const ITEM =
  '--item <itemId>        Id of the folder or file; also accepted as the positional argument'
const IMPORT_FLAGS = {
  source:
    '--source <path>        Folder or ZIP file on this computer; also accepted as the positional argument',
  to: '--to <folderId>        Id of the department or folder the import goes into',
  'dry-run': '--dry-run              Print what would be imported and change nothing'
}

export const KNOWLEDGE_COMMAND_SCOPED_FLAG_HELP: Record<string, Record<string, string>> = {
  'knowledge search': {
    question: '--question <text>      What to look for; also accepted as the positional argument',
    limit: '--limit <n>            Most passages to return'
  },
  'knowledge read': {
    item: ITEM,
    at: '--at <passage>         Passage number a search result gave',
    before: '--before <n>           Passages to include before it',
    after: '--after <n>            Passages to include after it'
  },
  'knowledge list': {
    folder:
      '--folder <folderId>    Id of the folder to list; also accepted as the positional argument'
  },
  'knowledge get': { item: ITEM },
  'knowledge mkdir': {
    'folder-name':
      '--folder-name <name>   Name of the new folder; also accepted as the positional argument',
    in: '--in <folderId>        Id of the department or folder to create it in'
  },
  'knowledge upload': {
    file: '--file <path>          File on this computer; also accepted as the positional argument',
    to: '--to <folderId>        Id of the folder the file goes into',
    replace: '--replace <itemId>     Id of the file this becomes a new version of'
  },
  'knowledge download': {
    item: ITEM,
    out: '--out <path>           Where to save the file on this computer'
  },
  'knowledge import': IMPORT_FLAGS,
  'knowledge import-status': {
    import:
      '--import <importId>    Id from `knowledge imports`; also accepted as the positional argument'
  }
}

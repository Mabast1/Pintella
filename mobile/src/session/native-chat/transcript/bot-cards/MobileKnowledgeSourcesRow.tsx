// OctoTEK: the Knowledge documents an answer came from, as one line; tapping it lists them.
import { BookOpen, FileSpreadsheet, FileText, Presentation } from 'lucide-react-native'
import { kbFileExtension } from '../../../../../../src/shared/octotek/knowledge'
import {
  kbSourcePagesLabel,
  knowledgeSourcesTitle,
  type KnowledgeSourcesNote
} from '../../../../../../src/shared/octotek/knowledge-sources'
import { ListGroup, ListRow } from '../../../../components/list/ListGroup'
import { useMobileTranslation } from '../../../../i18n/use-mobile-translation'
import { useMobileColors } from '../../../../theme/use-mobile-color-scheme'
import {
  MobileNativeChatDetailsSheet,
  MobileNativeChatSheetGroups,
  useMobileNativeChatDetailsSheet
} from '../kit/MobileNativeChatDetailsSheet'
import { NOTIFICATION_MARK } from '../kit/MobileNativeChatNotificationRow'
import { MobileNativeChatSettledLine } from '../kit/MobileNativeChatSettledLine'

function documentIcon(title: string): typeof FileText {
  const extension = kbFileExtension(title)
  if (extension === 'xlsx' || extension === 'csv') {
    return FileSpreadsheet
  }
  return extension === 'pptx' ? Presentation : FileText
}

export function MobileKnowledgeSourcesRow({
  note,
  cardId,
  fontScale
}: {
  note: KnowledgeSourcesNote
  cardId: string
  fontScale: number
}): React.JSX.Element {
  const colors = useMobileColors()
  const t = useMobileTranslation()
  const sheet = useMobileNativeChatDetailsSheet()
  const title = knowledgeSourcesTitle(note, t)
  const [first] = note.documents
  const more = note.documents.length - 1
  const names =
    more > 0
      ? t('chat.botCards.knowledge.namedAndMore', '{{name}} +{{count}} more', {
          name: first?.title ?? '',
          count: more
        })
      : (first?.title ?? '')
  return (
    <>
      <MobileNativeChatSettledLine
        icon={<BookOpen size={NOTIFICATION_MARK} strokeWidth={2} color={colors.textMuted} />}
        label={title}
        detail={names}
        onPress={sheet.show}
        accessibilityLabel={`${title}: ${names}`}
        fontScale={fontScale}
        testID={`knowledge-sources:${cardId}`}
      />
      <MobileNativeChatDetailsSheet sheet={sheet} title={title}>
        <MobileNativeChatSheetGroups>
          <ListGroup>
            {note.documents.map((document) => {
              const Icon = documentIcon(document.title)
              const place = [document.path.join(' / '), kbSourcePagesLabel(document.passages, t)]
              return (
                <ListRow
                  key={`${document.orgId}:${document.itemId}`}
                  leading={<Icon size={18} strokeWidth={2} color={colors.textMuted} />}
                  title={document.title}
                  subtitle={place.filter(Boolean).join(' · ') || undefined}
                  wrapTitle
                />
              )
            })}
          </ListGroup>
        </MobileNativeChatSheetGroups>
      </MobileNativeChatDetailsSheet>
    </>
  )
}

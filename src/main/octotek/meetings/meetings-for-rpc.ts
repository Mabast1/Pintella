// Pintella: the parts of the desktop's meetings modules the meetings.* RPC methods use.
export {
  approveMeeting,
  colleagueMeetingsStatus,
  declineMeeting,
  joinMeeting,
  leaveMeeting,
  meetingDetail,
  meetingFollowUp,
  saveColleagueMeetingSettings
} from './desktop-meetings'
export {
  connectedBrowsers,
  demoPlans,
  preferBrowser,
  rehearse,
  saveDemoPlan,
  stageControl,
  stageView,
  startDemo
} from './meetings-demos'
export { failure, listMeetings, localBot, signedInAccount } from './meetings-session'

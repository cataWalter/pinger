import { lazy } from 'react'
import { loadDeferredLocales } from './i18n'

function withLocales<T>(loader: () => Promise<T>): Promise<T> {
  return Promise.all([loader(), loadDeferredLocales()]).then(([module]) => module)
}

export const SettingsDialog = lazy(() => withLocales(() => import('./SettingsDialog')).then((module) => ({ default: module.SettingsDialog })))
export const AIResultDialogs = lazy(() => withLocales(() => import('./AIResultDialogs')).then((module) => ({ default: module.AIResultDialogs })))
export const MediaApprovalDialog = lazy(() => import('./ConfirmDialogs').then((module) => ({ default: module.MediaApprovalDialog })))
export const GeneratedImageDialog = lazy(() => import('./ConfirmDialogs').then((module) => ({ default: module.GeneratedImageDialog })))
export const LeaveRoomDialog = lazy(() => import('./ConfirmDialogs').then((module) => ({ default: module.LeaveRoomDialog })))
export const RedactDialog = lazy(() => import('./ConfirmDialogs').then((module) => ({ default: module.RedactDialog })))
export const ForwardMessageDialog = lazy(() => withLocales(() => import('./RoomDialogs')).then((module) => ({ default: module.ForwardMessageDialog })))
export const MediaGalleryDialog = lazy(() => withLocales(() => import('./RoomDialogs')).then((module) => ({ default: module.MediaGalleryDialog })))
export const ImproveDraftDialog = lazy(() => withLocales(() => import('./ImproveDraftDialog')).then((module) => ({ default: module.ImproveDraftDialog })))
export const QuickSwitcher = lazy(() => import('./QuickSwitcher').then((module) => ({ default: module.QuickSwitcher })))
export const RoomInfoDialog = lazy(() => import('./RoomInfoDialog').then((module) => ({ default: module.RoomInfoDialog })))
export const ThreadPanel = lazy(() => withLocales(() => import('./ThreadPanel')).then((module) => ({ default: module.ThreadPanel })))
export const ProfilePhotoViewer = lazy(() => import('./ProfilePhotoViewer').then((module) => ({ default: module.ProfilePhotoViewer })))
export const VerificationDialog = lazy(() => import('./VerificationDialog').then((module) => ({ default: module.VerificationDialog })))

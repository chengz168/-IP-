export const videoRouteConfirmationMessage = '还不能确定视频类型，请在第四步选择制作方式，再继续生成。';

export function videoRouteConfirmationReason(draft, route = draft.video?.routing) {
 if (!draft.confirmed || !draft.finalText?.trim() || route?.policy !== 'auto' || route.confidence !== 'low') return '';
 return videoRouteConfirmationMessage;
}

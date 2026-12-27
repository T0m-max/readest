export type AnnotationToolType =
  | 'copy'
  | 'copylink'
  | 'highlight'
  | 'annotate'
  | 'search'
  | 'dictionary'
  | 'contextdictionary'
  | 'xray'
  | 'systemdictionary'
  | 'vocabulary'
  | 'translate'
  | 'tts'
  | 'proofread'
  | 'share'
  | 'shareqr'
  | 'quotecard';

// Ask AI already has its own selection button outside the customizable toolbar.
export type AnnotationQuickAction = AnnotationToolType | 'askai';

// A toolbar entry: a tool, or a separator that groups the tools around it.
export type AnnotationToolbarItem = AnnotationToolType | 'separator';

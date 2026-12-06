export interface Rational {
  num: number;
  den: number;
}

export interface SignedTerm {
  sign: 1 | -1;
  expr: Expr;
}

export type Expr =
  | { kind: 'number'; value: Rational }
  | { kind: 'var'; name: string }
  | { kind: 'pow'; base: Expr; exp: number }
  | { kind: 'neg'; expr: Expr }
  | { kind: 'group'; inner: Expr }
  | { kind: 'mul'; factors: Expr[] }
  | { kind: 'div'; num: Expr; den: Expr }
  | { kind: 'add'; terms: SignedTerm[] };

export interface Monomial {
  coeff: Rational;
  vars: Record<string, number>; // variable name -> positive integer exponent
}

export interface Polynomial {
  terms: Monomial[];
}

export type StepType =
  | 'title'
  | 'rule'
  | 'expand_minus'
  | 'expand_plus'
  | 'distribute'
  | 'collect_like'
  | 'multiply_monomials'
  | 'sort_standard'
  | 'final'
  | 'typical_mistake'
  | 'summary'
  | 'quiz_pause'
  | 'outro';

export interface SignFlipAction {
  kind: 'sign_flip';
  termLabel: string;
  originalSign: '+' | '−';
  hadHiddenPlus: boolean;
  newSign: '+' | '−';
  resultTerm: string;
}

export interface DistributeArcAction {
  kind: 'distribute_arc';
  factorLabel: string;
  factorSign: '+' | '−';
  targetTermLabel: string;
  targetSign: '+' | '−';
  resultSign: '+' | '−';
  resultTerm: string;
}

export interface LikeGroupAction {
  kind: 'like_group';
  groupKey: string;
  varPartLabel: string;
  colorIndex: number;
  shape: 'underline' | 'double' | 'wave' | 'box';
  terms: string[];
  coeffExpression: string; // e.g. "3 + 4 − 6 = 1"
  resultTerm: string;
}

export interface MistakeCompareAction {
  kind: 'mistake_compare';
  mistakeType: MistakeType;
  mistakeTitle: string;
  wrongExpr: string;
  rightExpr: string;
  explanation: string;
}

export type StepAction =
  | SignFlipAction
  | DistributeArcAction
  | LikeGroupAction
  | MistakeCompareAction;

export interface Step {
  id: string;
  type: StepType;
  title: string;
  ruleName: string;
  ruleShort: string;
  exprBefore: string;
  exprAfter: string;
  exprBeforeAst?: Expr;
  exprAfterAst?: Expr;
  actions: StepAction[];
  narration: string;
  animation: SceneAnimationType;
  durationSec: number;
  customDurationSec?: number;
  zoomTarget?: boolean;
  checkSubstitution?: {
    assignments: Record<string, number>;
    beforeVal: string;
    afterVal: string;
  };
  extraLines?: string[];
  quizCountdownSec?: number;
}

export type SceneAnimationType =
  | 'title_card'
  | 'rule_card'
  | 'minus_fly_flip'
  | 'plus_dissolve'
  | 'distribute_arcs'
  | 'monomial_combine'
  | 'like_terms_slide'
  | 'standard_sort'
  | 'final_box'
  | 'mistake_split'
  | 'summary_sheet'
  | 'quiz_timer'
  | 'outro_card';

export type VisualThemePreset = 'chalkboard' | 'notebook' | 'clean_white';
export type AspectRatioMode = '16:9' | '9:16';
export type TemplateType = 'single' | 'full_topic' | 'short' | 'my_mistake';

export interface SceneStyle {
  preset: VisualThemePreset;
  darkMode: boolean;
  aspectRatio: AspectRatioMode;
  enableZoom: boolean;
  watermarkText: string;
  introSubtitle: string;
  outroText: string;
  showSubtitles: boolean;
  showHistoryRibbon: boolean;
  showSubstitutionCheck: boolean;
  accentColor: string;
}

export interface Scene {
  step: Step;
  index: number;
  totalSteps: number;
  historyLines: string[];
  style: SceneStyle;
}

export interface TimelineEntry {
  stepId: string;
  stepIndex: number;
  startSec: number;
  endSec: number;
  durationSec: number;
  title: string;
}

export interface Timeline {
  entries: TimelineEntry[];
  totalDurationSec: number;
  fps: number;
  totalFrames: number;
}

export interface NarrationBlock {
  stepId: string;
  stepIndex: number;
  label: string;
  text: string;
  estimatedDurationSec: number;
  startSec: number;
  endSec: number;
}

export interface AudioMarker {
  stepId: string;
  timeSec: number;
}

export interface AudioTrack {
  mode: 'none' | 'single' | 'per_step';
  singleFileName?: string;
  singleAudioUrl?: string;
  singleDurationSec?: number;
  stepFiles: Record<string, { fileName: string; url: string; durationSec: number }>;
  markers: AudioMarker[];
  offsetSec: number; // global audio sync offset (±)
  bgmFileName?: string;
  bgmUrl?: string;
  bgmVolume: number; // 0..1
  bgmDuckVolume: number; // 0..1 during speech
}

export interface ExportSettings {
  format: 'mp4' | 'webm';
  resolution: '1080p' | '720p' | '9:16-1080';
  fps: 30;
  videoBitrateMbps: number;
  subtitleMode: 'burned' | 'srt' | 'both';
  speechWpm: number;
  includeLabelsInTxt: boolean;
  narrationVariant: number;
}

export interface VideoProject {
  id: string;
  name: string;
  topicTitle: string;
  template: TemplateType;
  expressions: string[];
  userWrongAnswer?: string;
  steps: Step[];
  style: SceneStyle;
  exportSettings: ExportSettings;
  audio: AudioTrack;
  customSpokenDict: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export type MistakeType =
  | 'partial_sign_flip'
  | 'distribute_first_only'
  | 'multiply_sign_error'
  | 'combine_unlike_terms'
  | 'dropped_coeff_one'
  | 'x_plus_x_is_x2';

export interface ErrorDiagnosis {
  isEquivalent: boolean;
  mistakeType?: MistakeType;
  title: string;
  explanation: string;
  wrongExpr: string;
  correctExpr: string;
  hint: string;
}

export interface RuleDefinition {
  id: string;
  stepType: StepType;
  name: string;
  shortRule: string;
  match: (expr: Expr) => boolean;
  apply: (expr: Expr) => { nextExpr: Expr; step: Omit<Step, 'id' | 'durationSec' | 'narration'> } | null;
  narrationTemplates: string[];
  sceneTemplate: SceneAnimationType;
}

export interface BatchItem {
  id: string;
  slug: string;
  fileName: string;
  topicTitle: string;
  expression: string;
  template?: TemplateType;
  expressions?: string[];
  hasBundledAudio?: boolean;
  status: 'pending' | 'rendering' | 'done' | 'error';
  error?: string;
}

export interface ChecklistItem {
  id: string;
  severity: 'ok' | 'warn' | 'error';
  label: string;
  detail: string;
}

/**
 * The parts of Figma's node tree the converter reads, as `GET /v1/files/:key/nodes` gives them. The
 * plugin sends the same shape. Every field is optional: a file is somebody else's content, so nothing
 * here is trusted to be present or well formed.
 */

export type FigmaColor = { r: number; g: number; b: number; a?: number };
export type FigmaVector = { x: number; y: number };
export type FigmaBox = { x: number; y: number; width: number; height: number };

export type FigmaPaint = {
  type: string;
  visible?: boolean;
  opacity?: number;
  color?: FigmaColor;
  gradientHandlePositions?: FigmaVector[];
  gradientStops?: { color: FigmaColor; position: number }[];
  /** FILL, FIT, TILE, and CROP (the plugin's name) or STRETCH (the REST API's) for a cropped image. */
  scaleMode?: string;
  imageRef?: string;
  imageTransform?: number[][];
  scalingFactor?: number;
};

export type FigmaEffect = {
  type: string;
  visible?: boolean;
  color?: FigmaColor;
  offset?: FigmaVector;
  radius?: number;
  spread?: number;
};

export type FigmaHyperlink = { type?: string; url?: string; nodeID?: string };

export type FigmaTypeStyle = {
  fontFamily?: string;
  fontWeight?: number;
  italic?: boolean;
  fontSize?: number;
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightUnit?: string;
  textCase?: string;
  textDecoration?: string;
  textAlignHorizontal?: string;
  textAlignVertical?: string;
  textAutoResize?: string;
  textTruncation?: string;
  opentypeFlags?: Record<string, number>;
  hyperlink?: FigmaHyperlink;
  fills?: FigmaPaint[];
};

export type FigmaComponentProperty = { type: string; value?: string | boolean; defaultValue?: string | boolean; variantOptions?: string[] };

export type FigmaNode = {
  id: string;
  name?: string;
  type: string;
  visible?: boolean;
  children?: FigmaNode[];
  absoluteBoundingBox?: FigmaBox | null;
  absoluteRenderBounds?: FigmaBox | null;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  strokeAlign?: string;
  strokeDashes?: number[];
  individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  effects?: FigmaEffect[];
  cornerRadius?: number;
  rectangleCornerRadii?: number[];
  opacity?: number;
  blendMode?: string;
  clipsContent?: boolean;
  isMask?: boolean;
  /** An ellipse's slice, in radians, and its hole as a share of its radius. */
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  rotation?: number;
  constraints?: { horizontal?: string; vertical?: string };
  layoutMode?: string;
  layoutWrap?: string;
  layoutPositioning?: string;
  layoutSizingHorizontal?: string;
  layoutSizingVertical?: string;
  layoutGrow?: number;
  layoutAlign?: string;
  primaryAxisAlignItems?: string;
  counterAxisAlignItems?: string;
  counterAxisAlignContent?: string;
  counterAxisSpacing?: number;
  itemSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  minWidth?: number | null;
  maxWidth?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  gridRowCount?: number;
  gridColumnCount?: number;
  gridRowGap?: number;
  gridColumnGap?: number;
  gridColumnsSizing?: string;
  gridRowsSizing?: string;
  gridRowAnchorIndex?: number;
  gridColumnAnchorIndex?: number;
  gridRowSpan?: number;
  gridColumnSpan?: number;
  characters?: string;
  style?: FigmaTypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, FigmaTypeStyle>;
  lineTypes?: string[];
  lineIndentations?: number[];
  styles?: Record<string, string>;
  componentId?: string;
  componentProperties?: Record<string, FigmaComponentProperty>;
  componentPropertyReferences?: Record<string, string>;
  componentPropertyDefinitions?: Record<string, FigmaComponentProperty>;
  overrides?: { id?: string; overriddenFields?: string[] }[];
};

export type FigmaComponentMeta = { key?: string; name?: string; componentSetId?: string };
export type FigmaStyleMeta = { key?: string; name?: string; styleType?: string };

/** One entry of the `nodes` map: a node asked for, with the components and styles it names. */
export type FigmaNodeEntry = {
  document: FigmaNode;
  components?: Record<string, FigmaComponentMeta>;
  componentSets?: Record<string, FigmaComponentMeta>;
  styles?: Record<string, FigmaStyleMeta>;
};

/** The `nodes` field of `files/:key/nodes`, by node id. Figma gives null for an id it could not find. */
export type FigmaNodes = Record<string, FigmaNodeEntry | null>;

const TYPE_NAME: Record<string, string> = {
  frame: 'Frame',
  text: 'Text',
  rect: 'Rectangle',
  ellipse: 'Ellipse',
  image: 'Image',
  vector: 'Vector',
  group: 'Group',
  page: 'Page',
}

/** The word people use for a node type ("Rectangle", not "rect"). */
export const typeName = (type: string) => TYPE_NAME[type] ?? 'Layer'

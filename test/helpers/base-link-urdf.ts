/**
 * A robot that already HAS a `base_link` block — what "New robot" wrote before
 * the starter became an empty `<robot>` (the first part added is now the base),
 * and so what every project made before that still contains. Tests that are
 * about joining parts onto an existing base use this as their fixture.
 */
export function baseLinkUrdf(name = 'my_robot'): string {
  const safe = name.replace(/[^A-Za-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'my_robot'
  return (
    `<?xml version="1.0"?>\n` +
    `<robot name="${safe}">\n` +
    `  <material name="steel"><color rgba="0.62 0.65 0.69 1"/></material>\n` +
    `  <link name="base_link">\n` +
    `    <visual>\n` +
    `      <geometry><box size="0.08 0.08 0.02"/></geometry>\n` +
    `      <material name="steel"/>\n` +
    `    </visual>\n` +
    `  </link>\n` +
    `</robot>\n`
  )
}

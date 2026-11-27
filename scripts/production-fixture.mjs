import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate';

/** Repackage a generated Core build the way slicer projects store external components. */
export function productionFixture(bytes, path = '/3D/Objects/Mesh.model') {
  const files = unzipSync(bytes);
  const source = strFromU8(files['3D/3dmodel.model']);
  const header = source.slice(0, source.indexOf('<resources>'));
  const resources = source.slice(source.indexOf('<resources>'), source.indexOf('</resources>') + '</resources>'.length);
  const build = source.slice(source.indexOf('<build>'));
  const ids = [...resources.matchAll(/<object id="(\d+)"/g)].map((match) => match[1]);
  const xmlns = ' xmlns:prod="http://schemas.microsoft.com/3dmanufacturing/production/2015/06"';
  files['3D/Objects/Mesh.model'] = strToU8(header + resources + '<build/></model>');
  files['3D/3dmodel.model'] = strToU8(header.replace('<model ', '<model' + xmlns + ' requiredextensions="prod" ') +
    '<resources>' + ids.map((id) => '<object id="' + id + '"><components><component objectid="' +
      id + '" prod:path="' + path + '"/></components></object>').join('') + '</resources>' + build);
  files['Metadata/project_settings.config'] = strToU8('{}');
  return zipSync(files);
}

import {auditFiles} from './audit/files.js';

try {
  const details = process.argv[2] === '--details';
  const report = auditFiles(process.argv.slice(details ? 3 : 2),{details});
  console.log(JSON.stringify(report,null,2));
  if (report.summary.compiledDocuments !== report.summary.documents) process.exitCode = 1;
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}

const {
  FieldValue,
  authenticate,
  assertAllowedKeys,
  fail,
  isCommunityAdmin,
  json,
  parseJsonBody,
  setCors,
} = require('../community-media.cjs');

module.exports = async function handler(request, response) {
  if (request.method === 'OPTIONS') {
    if (!setCors(request, response)) return json(response, 403, { error: 'Origin not allowed.' });
    response.status(204).end();
    return;
  }
  if (!setCors(request, response)) return json(response, 403, { error: 'Origin not allowed.' });
  if (request.method !== 'POST') {
    response.setHeader('Allow', 'POST, OPTIONS');
    return json(response, 405, { error: 'Method not allowed.' });
  }
  try {
    const body = parseJsonBody(request);
    assertAllowedKeys(body, ['reportId', 'status']);
    const { uid, db } = await authenticate(request);
    if (!await isCommunityAdmin(db, uid)) {
      return json(response, 403, { error: 'Community admin access is required.' });
    }

    const reportId = typeof body.reportId === 'string' ? body.reportId : '';
    const status = typeof body.status === 'string' ? body.status : '';
    if (!/^[A-Za-z0-9_-]{1,128}$/.test(reportId) || !['resolved', 'dismissed'].includes(status)) {
      return json(response, 400, { error: 'Report resolution details are invalid.' });
    }
    const reportRef = db.doc(`reports/${reportId}`);
    const reportSnapshot = await reportRef.get();
    const report = reportSnapshot.data() || {};
    if (!reportSnapshot.exists || !['post', 'comment'].includes(report.targetType)) {
      return json(response, 404, { error: 'Community report not found.' });
    }
    if (report.status !== 'open') {
      return json(response, 409, { error: 'This report has already been handled.' });
    }
    await reportRef.update({
      status,
      resolvedBy: uid,
      resolvedAt: FieldValue.serverTimestamp(),
    });
    return json(response, 200, { resolved: true, status });
  } catch (error) {
    return fail(response, error);
  }
};

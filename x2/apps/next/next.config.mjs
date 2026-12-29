// X2_ALLOWED is only set by the host check's later passes; unset means Next's defaults.
const allowed = process.env.X2_ALLOWED ? JSON.parse(process.env.X2_ALLOWED) : undefined;
export default allowed ? { allowedDevOrigins: allowed } : {};

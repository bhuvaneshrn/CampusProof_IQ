import jwt from 'jsonwebtoken';
import { queryOne } from '../db/index.js';

const JWT_SECRET = process.env.JWT_SECRET || 'campusproof_iq_super_secret_jwt_key_change_in_prod';

export const PRIVILEGED_ROLES = [
  'main_admin',
  'university_admin',
  'college_admin',
  'tnp_officer',
];

export function signToken(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      collegeId: user.college_id,
      universityId: user.university_id,
      department: user.department,
      email: user.email,
      name: user.name,
    },
    JWT_SECRET,
    { expiresIn: '24h' }
  );
}

export function authenticate(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    next();
  } catch {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

export function authorizeRoles(...roles) {
  return async (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: 'Authentication required' });
    if (!roles.includes(req.user.role)) {
      return res.status(403).json({
        error: `Access denied for role '${req.user.role}'. Required: ${roles.join(', ')}`,
      });
    }
    const dbUser = await queryOne('SELECT status FROM users WHERE id = $1', [req.user.id]);
    if (!dbUser || dbUser.status !== 'active') {
      return res.status(403).json({ error: 'Account is disabled or no longer active' });
    }
    next();
  };
}

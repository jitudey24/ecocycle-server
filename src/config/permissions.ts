import { createAccessControl } from 'better-auth/plugins/access';
import {
  adminAc,
  defaultStatements,
  userAc,
} from 'better-auth/plugins/admin/access';

const statement = { ...defaultStatements } as const;

export const ac = createAccessControl(statement);

export const adminRole = ac.newRole({ ...adminAc.statements });
export const operatorRole = ac.newRole({ ...userAc.statements });
export const customerRole = ac.newRole({ ...userAc.statements });

export const roles = {
  customer: customerRole,
  operator: operatorRole,
  admin: adminRole,
};

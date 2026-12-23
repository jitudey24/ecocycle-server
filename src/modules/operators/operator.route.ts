import { Router } from 'express';
import {
  createOperatorHandler,
  deleteOperatorHandler,
  getOperatorByIdHandler,
  listOperatorOptionsHandler,
  listOperatorsHandler,
  updateOperatorHandler,
  updateOperatorStatusHandler,
} from './operator.controller.js';

export const operatorAdminRoutes = Router();

operatorAdminRoutes.get('/', listOperatorsHandler);
operatorAdminRoutes.get('/options', listOperatorOptionsHandler);
operatorAdminRoutes.get('/:id', getOperatorByIdHandler);
operatorAdminRoutes.post('/', createOperatorHandler);
operatorAdminRoutes.patch('/:id', updateOperatorHandler);
operatorAdminRoutes.patch('/:id/status', updateOperatorStatusHandler);
operatorAdminRoutes.delete('/:id', deleteOperatorHandler);

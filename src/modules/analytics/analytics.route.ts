import { Router } from 'express';
import {
  getAdminAnalyticsHandler,
  getCustomerAnalyticsHandler,
  getOperatorAnalyticsHandler,
} from './analytics.controller.js';

export const adminAnalyticsRoutes = Router();
adminAnalyticsRoutes.get('/', getAdminAnalyticsHandler);

export const operatorAnalyticsRoutes = Router();
operatorAnalyticsRoutes.get('/', getOperatorAnalyticsHandler);

export const customerAnalyticsRoutes = Router();
customerAnalyticsRoutes.get('/', getCustomerAnalyticsHandler);

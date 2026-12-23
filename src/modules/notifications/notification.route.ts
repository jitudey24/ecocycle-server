import { Router } from 'express';
import {
  getUnreadNotificationCountHandler,
  listMyNotificationsHandler,
  markAllNotificationsReadHandler,
  markNotificationReadHandler,
} from './notification.controller.js';

export const notificationRoutes = Router();

notificationRoutes.get('/', listMyNotificationsHandler);
notificationRoutes.get('/unread-count', getUnreadNotificationCountHandler);
notificationRoutes.patch('/read-all', markAllNotificationsReadHandler);
notificationRoutes.patch('/:id/read', markNotificationReadHandler);

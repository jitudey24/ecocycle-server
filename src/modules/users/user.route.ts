import { Router } from 'express';
import {
  getMyProfileHandler,
  updateMyProfileHandler,
} from './user.controller.js';

const router = Router();

router.get('/', getMyProfileHandler);
router.patch('/', updateMyProfileHandler);

export const userProfileRoutes = router;

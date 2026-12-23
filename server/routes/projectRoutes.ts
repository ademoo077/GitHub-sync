import express from 'express';
import {
  createProject,
  deleteProject,
  getProjectDetail,
  listProjects,
  moveRepoToProject,
  ProjectForbiddenError,
  ProjectValidationError,
  updateProject,
} from '../projectService.ts';
import { getLanNetworkInfo } from '../networkConfig.ts';
import { type AuthRequest, sendSafeError } from './middleware.ts';

function handleProjectError(res: express.Response, err: unknown, fallback: string) {
  if (err instanceof ProjectForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof ProjectValidationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  sendSafeError(res, err, fallback, 400);
}

export function createProjectRouter(): express.Router {
  const router = express.Router();

  router.get('/api/projects', async (_req, res) => {
    try {
      const projects = await listProjects();
      res.json({ projects, lanNetwork: getLanNetworkInfo() });
    } catch (err) {
      handleProjectError(res, err, 'Erreur chargement projets');
    }
  });

  router.get('/api/projects/:id', async (req, res) => {
    try {
      const detail = await getProjectDetail(req.params.id);
      res.json({ ...detail, lanNetwork: getLanNetworkInfo() });
    } catch (err) {
      handleProjectError(res, err, 'Projet introuvable');
    }
  });

  router.post('/api/projects', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const project = await createProject(
        req.body || {},
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.status(201).json({ project });
    } catch (err) {
      handleProjectError(res, err, 'Création du projet impossible');
    }
  });

  router.patch('/api/projects/:id', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const project = await updateProject(req.params.id, req.body || {}, authReq.authRole);
      res.json({ project });
    } catch (err) {
      handleProjectError(res, err, 'Mise à jour du projet impossible');
    }
  });

  router.delete('/api/projects/:id', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const result = await deleteProject(req.params.id, authReq.authRole);
      res.json(result);
    } catch (err) {
      handleProjectError(res, err, 'Suppression du projet impossible');
    }
  });

  router.patch('/api/repos/:id/project', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const projectId = String(req.body?.projectId || '').trim();
      if (!projectId) {
        res.status(400).json({ error: 'Champ projectId requis.' });
        return;
      }
      const result = await moveRepoToProject(req.params.id, projectId, authReq.authRole);
      res.json(result);
    } catch (err) {
      handleProjectError(res, err, 'Déplacement du dépôt impossible');
    }
  });

  return router;
}

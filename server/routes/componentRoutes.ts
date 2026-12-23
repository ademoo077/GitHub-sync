import express from 'express';
import {
  ComponentForbiddenError,
  ComponentValidationError,
  createProjectComponent,
  createProjectComponentPair,
  deleteProjectComponent,
  getComponentComposeManifest,
  listAllComponents,
  listComponentsForProject,
  PINNED_COMPONENT_IMAGES,
  regenerateComponentCredentials,
  restartProjectComponent,
  revealComponentCredentials,
} from '../componentService.ts';
import { getLanNetworkInfo } from '../networkConfig.ts';
import { type AuthRequest, sendSafeError } from './middleware.ts';

function handleComponentError(res: express.Response, err: unknown, fallback: string) {
  if (err instanceof ComponentForbiddenError) {
    res.status(403).json({ error: err.message });
    return;
  }
  if (err instanceof ComponentValidationError) {
    res.status(400).json({ error: err.message });
    return;
  }
  sendSafeError(res, err, fallback, 400);
}

export function createComponentRouter(): express.Router {
  const router = express.Router();

  router.get('/api/components/catalog', (_req, res) => {
    res.json({
      catalog: [
        {
          type: 'postgres',
          shortName: 'PostgreSQL',
          image: PINNED_COMPONENT_IMAGES.postgres.image,
          volumeMountPath: PINNED_COMPONENT_IMAGES.postgres.volumeMountPath,
          cpuLimit: PINNED_COMPONENT_IMAGES.postgres.cpuLimit,
          memoryLimitMb: PINNED_COMPONENT_IMAGES.postgres.memoryLimitMb,
          healthcheckSummary: PINNED_COMPONENT_IMAGES.postgres.healthcheckSummary,
        },
        {
          type: 'redis',
          shortName: 'Redis',
          image: PINNED_COMPONENT_IMAGES.redis.image,
          volumeMountPath: PINNED_COMPONENT_IMAGES.redis.volumeMountPath,
          cpuLimit: PINNED_COMPONENT_IMAGES.redis.cpuLimit,
          memoryLimitMb: PINNED_COMPONENT_IMAGES.redis.memoryLimitMb,
          healthcheckSummary: PINNED_COMPONENT_IMAGES.redis.healthcheckSummary,
        },
        {
          type: 's3',
          shortName: 'Stockage S3',
          engineLabel: 'Garage S3 (remplace MinIO communautaire archivé)',
          image: PINNED_COMPONENT_IMAGES.s3.image,
          volumeMountPath: PINNED_COMPONENT_IMAGES.s3.volumeMountPath,
          cpuLimit: PINNED_COMPONENT_IMAGES.s3.cpuLimit,
          memoryLimitMb: PINNED_COMPONENT_IMAGES.s3.memoryLimitMb,
          healthcheckSummary: PINNED_COMPONENT_IMAGES.s3.healthcheckSummary,
        },
      ],
    });
  });

  router.get('/api/components', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const components = await listAllComponents(authReq.authRole);
      res.json({ components });
    } catch (err) {
      handleComponentError(res, err, 'Erreur chargement composants');
    }
  });

  router.get('/api/projects/:projectId/components', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const components = await listComponentsForProject(req.params.projectId, authReq.authRole);
      res.json({ components, lanNetwork: getLanNetworkInfo() });
    } catch (err) {
      handleComponentError(res, err, 'Erreur chargement composants du projet');
    }
  });

  router.post('/api/projects/:projectId/components', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const wantsBoth =
        req.body?.environment === 'both' || req.body?.createBoth === true;
      if (wantsBoth) {
        const result = await createProjectComponentPair(
          {
            projectId: req.params.projectId,
            type: String(req.body?.type || ''),
            name: String(req.body?.name || ''),
          },
          authReq.authUser || 'operator',
          authReq.authRole
        );
        res.status(201).json(result);
        return;
      }

      const result = await createProjectComponent(
        {
          projectId: req.params.projectId,
          type: String(req.body?.type || ''),
          name: String(req.body?.name || ''),
          environment: req.body?.environment === 'production' ? 'production' : 'staging',
        },
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.status(201).json(result);
    } catch (err) {
      handleComponentError(res, err, 'Création du composant impossible');
    }
  });

  router.post('/api/components/:id/credentials', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const result = await revealComponentCredentials(
        req.params.id,
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.json(result);
    } catch (err) {
      handleComponentError(res, err, 'Accès aux identifiants refusé');
    }
  });

  router.get('/api/components/:id/compose', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const result = await getComponentComposeManifest(req.params.id, authReq.authRole);
      res.json(result);
    } catch (err) {
      handleComponentError(res, err, 'Accès au manifeste Compose refusé');
    }
  });

  router.post('/api/components/:id/restart', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const component = await restartProjectComponent(
        req.params.id,
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.json({ component });
    } catch (err) {
      handleComponentError(res, err, 'Redémarrage du composant impossible');
    }
  });

  router.post('/api/components/:id/regenerate', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const result = await regenerateComponentCredentials(
        req.params.id,
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.json(result);
    } catch (err) {
      handleComponentError(res, err, 'Régénération des identifiants impossible');
    }
  });

  router.delete('/api/components/:id', async (req, res) => {
    const authReq = req as AuthRequest;
    try {
      const confirmName = String(req.body?.confirmName || '');
      const result = await deleteProjectComponent(
        req.params.id,
        confirmName,
        authReq.authUser || 'operator',
        authReq.authRole
      );
      res.json(result);
    } catch (err) {
      handleComponentError(res, err, 'Suppression du composant impossible');
    }
  });

  return router;
}

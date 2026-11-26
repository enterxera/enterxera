import { handleApiRequest, type ApiEnv } from '../../src/lib/server/apiRouter';

interface PagesContext {
  request: Request;
  env: ApiEnv;
}

export const onRequest = async (context: PagesContext): Promise<Response> => {
  return handleApiRequest(context.request, context.env);
};

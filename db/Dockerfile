FROM mysql:8.4
# Os scripts de init ficam dentro da imagem (funciona em stacks Git do Portainer CE,
# onde bind mounts relativos não resolvem para o host).
COPY init/ /docker-entrypoint-initdb.d/

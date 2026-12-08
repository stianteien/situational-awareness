FROM nginx:alpine
COPY index.html js/ vendor/ /usr/share/nginx/html/
# nginx defaults .js to application/javascript; ES modules need a JS MIME type.
RUN printf 'types { text/javascript js; }\n' > /etc/nginx/conf.d/mime-js.conf